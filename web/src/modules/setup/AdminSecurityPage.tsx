// Admin › Security: the agency's password and session policy, whether two-step verification is required,
// who has it on, the sign-in history of every attempt, and signing a person out everywhere or resetting
// their two-step verification.
import { Stopped } from '../../platform/Stopped';
import { LogoutOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Select, Skeleton, Space, Tag, Tooltip, Typography } from 'antd';
import { Link, useSearchParams } from 'react-router';
import { PartTabs } from '../../platform/Views';
import { useState } from 'react';
import { api } from '../../lib/api';
import { phoneCells } from '../../lib/phoneTable';
import { formatDateTime, formatIp } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { SingleSignOn } from './SingleSignOn';
import { ProgramAccess } from './ProgramAccess';
import { PolicyTab, useSecurity } from './SecurityPolicy';
import { Head, Page } from '../../ui/Page';
import { DataTable } from '../../platform/DataTable';
import '../../styles/security.css';

interface SignIn { id: string; at: string; email: string | null; user_id: string | null; user_name: string | null; outcome: 'success' | 'failed' | 'second_step' | 'locked' | 'unlocked' | 'signed_out'; method: string; detail?: string | null; ip: string | null; place?: string | null; user_agent: string | null }

const device = (ua: string | null) => {
  if (!ua) return '—';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
};

export function AdminSecurityPage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams();
  if (!can('setup.customize') && !can('setup.users')) return <Stopped kind="refused" />;
  return (
    <Page cards parts>
      <Head title="Security" tab="Security" />
      <PartTabs activeKey={params.get('tab') ?? 'policy'} onChange={(t) => setParams(t === 'policy' ? {} : { tab: t }, { replace: true })} items={[
        { key: 'policy', label: 'Policy', children: <PolicyTab /> },
        { key: 'single-sign-on', label: 'Single sign-on', children: <SingleSignOn /> },
        ...(can('setup.users') ? [{ key: 'member-access', label: 'Member access', children: <ProgramAccess /> }] : []),
        { key: 'people', label: 'Users', children: <PeopleTab /> },
        { key: 'history', label: 'Sign-in history', children: <HistoryTab /> },
        { key: 'after-hours', label: 'After-hours access', children: <AfterHoursTab /> },
      ]} />
    </Page>
  );
}

function PeopleTab() {
  const { meta, can } = useMeta();
  const { message, modal } = App.useApp();
  const { data, isPending, refetch } = useSecurity();
  if (isPending || !data) return <Skeleton active />;
  const byId = new Map(data.people.map((p) => [p.id, p]));
  const rows = meta.people.filter((p) => p.status === 'active' && byId.has(p.id)).map((p) => ({ ...p, ...byId.get(p.id)! }));
  const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: meta.agency.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : 'Never');
  const unlock = async (p: typeof rows[number]) => { try { await act('unlock_user', { user_id: p.id }); void message.success(`${p.name} can sign in again`); void refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Couldn’t unlock.'); } };
  const signOut = (p: typeof rows[number]) => modal.confirm({ title: `Sign ${p.name} out everywhere?`, content: 'This ends all of their active sessions.', okText: 'Sign out', okButtonProps: { danger: true },
    onOk: async () => { const r = await api<{ ended: number }>(`/api/admin/users/${p.id}/sign-out`, { json: {} }); void message.success(`${r.ended} ${r.ended === 1 ? 'session' : 'sessions'} ended`); void refetch(); } });
  const reset = (p: typeof rows[number]) => modal.confirm({ title: `Reset how ${p.name} signs in?`, content: 'Their passkeys, authenticator app and backup codes stop working, and they are signed out. With single sign-on they sign in again as before.', okText: 'Reset', okButtonProps: { danger: true },
    onOk: async () => { await api(`/api/admin/users/${p.id}/reset-two-step`, { json: {} }); void message.success('Sign-in reset'); void refetch(); } });
  return (
    <div className="ss-list ss-list-embedded">
      <DataTable className="pg-rows" opens={{ to: (p) => `/workforce/staff/${p.id}?tab=access` }} rowKey="id" dataSource={rows} pagination={false} columns={phoneCells<typeof rows[number]>([
        { title: 'User', key: 'n', render: (_, p) => <span><Link className="ss-row-link" to={`/workforce/staff/${p.id}?tab=access`}>{p.name}</Link><Typography.Text type="secondary"> · {p.email}</Typography.Text></span> },
        { title: 'Signs in with', key: 't', render: (_, p) => (p.sso ? <Tag color="green" icon={<SafetyCertificateOutlined />}>{p.passkeys ? 'Single sign-on, passkey' : 'Single sign-on'}</Tag> : p.passkeys || p.two_factor_enabled ? <Tag color="green" icon={<SafetyCertificateOutlined />}>{p.passkeys ? 'Passkey' : 'Authenticator app'}</Tag> : <Tag>Password only</Tag>) },
        { title: 'Sign-in', key: 's', render: (_, p) => (p.locked_until ? <Tag color="red">Locked until {when(p.locked_until)}</Tag> : 'Allowed') },
        { title: 'Active sessions', dataIndex: 'sessions' },
        { title: 'Last sign-in', key: 'l', render: (_, p) => when(p.last_sign_in) },
        { title: '', key: 'a', render: (_, p) => can('setup.users') ? (
          <Space size={4}>
            {p.locked_until && <Button size="small" onClick={() => void unlock(p)}>Unlock</Button>}
            <Tooltip title="End all sessions"><Button size="small" icon={<LogoutOutlined />} onClick={() => signOut(p)} disabled={!p.sessions}>Sign out</Button></Tooltip>
            {(p.two_factor_enabled || p.passkeys > 0 || p.sso) && <Button size="small" danger onClick={() => reset(p)}>Reset sign-in</Button>}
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
  const { data, isPending, error } = useQuery({ queryKey: ['admin', 'sign-ins', outcome, userId], queryFn: () => api<{ events: SignIn[] }>(`/api/admin/sign-ins?${new URLSearchParams({ ...(outcome ? { outcome } : {}), ...(userId ? { userId } : {}) })}`) });
  const when = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: meta.agency.timezone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date(iso));
  return (
    <div className="cl-stack">
      <Space wrap>
        <Select allowClear placeholder="Outcome" value={outcome} onChange={setOutcome} options={[{ value: 'success', label: 'Success' }, { value: 'failed', label: 'Failed' }, { value: 'second_step', label: 'Pending code' }, { value: 'locked', label: 'Locked out' }, { value: 'unlocked', label: 'Unlocked' }, { value: 'signed_out', label: 'Signed out' }]} aria-label="Outcome" className="tk-filter" />
        <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="User" value={userId} onChange={setUserId} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} aria-label="User" className="tk-filter" />
      </Space>
      {error ? <Alert type="error" showIcon title="Could not load sign-in history." /> : (
        <div className="ss-list ss-list-embedded">
          <DataTable className="pg-rows" opens={null} rowKey="id" loading={isPending} locale={{ emptyText: 'No sign-ins' }} dataSource={data?.events ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} columns={phoneCells<SignIn>([
            { title: 'Date and time', key: 'w', render: (_, e) => when(e.at) },
            { title: 'User', key: 'u', render: (_, e) => e.user_name ?? e.email ?? '—' },
            { title: 'Outcome', key: 'o', render: (_, e) => (e.outcome === 'success' ? <Tag color="green">Success</Tag> : e.outcome === 'failed' ? <><Tag color="red">Failed</Tag>{e.detail && <div className="sec-note">{e.detail}</div>}</> : e.outcome === 'locked' ? <Tag color="red">Locked out</Tag> : e.outcome === 'unlocked' ? <Tag>Unlocked</Tag> : e.outcome === 'signed_out' ? <Tag>Signed out</Tag> : <Tag color="gold">Pending code</Tag>) },
            { title: 'Method', key: 'm', render: (_, e) => ({ password: 'Password', authenticator: 'Authenticator code', backup_code: 'Backup code', passkey: 'Passkey', text_code: 'Texted code', sso: 'Single sign-on', sign_out: 'Signed out', admin: 'Administrator' }[e.method] ?? 'Other') },
            { title: 'Location', key: 'p', render: (_, e) => e.place ?? 'Not known' },
            { title: 'IP address', dataIndex: 'ip', render: (ip: string | null) => formatIp(ip) },
            { title: 'Device', key: 'd', render: (_, e) => device(e.user_agent) },
          ])} />
        </div>
      )}
    </div>
  );
}

interface AfterHours { id: string; user_name: string | null; at: string; until: string; reason: string; ip: string | null }
function AfterHoursTab() {
  const { data, isPending, error } = useQuery({ queryKey: ['admin', 'after-hours'], queryFn: () => act<{ uses: AfterHours[] }>('list_after_hours_access', {}) });
  if (error) return <Alert type="error" showIcon title="Could not load after-hours access." />;
  return (
    <div className="ss-list ss-list-embedded">
      <DataTable className="pg-rows" opens={null} rowKey="id" loading={isPending} dataSource={data?.uses ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No after-hours access' }} columns={phoneCells<AfterHours>([
        { title: 'User', key: 'u', render: (_, r) => <strong>{r.user_name}</strong> }, { title: 'Started', key: 'a', render: (_, r) => formatDateTime(r.at) }, { title: 'Reason', dataIndex: 'reason' }, { title: 'IP address', dataIndex: 'ip', render: (ip: string | null) => formatIp(ip) },
      ])} />
    </div>
  );
}
