// Admin › Security: the agency's password and session policy, whether two-step verification is required,
// who has it on, the sign-in history of every attempt, and signing a person out everywhere or resetting
// their two-step verification.
import { Stopped } from '../../platform/Stopped';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Select, Skeleton, Space } from 'antd';
import { Link, useSearchParams } from 'react-router';
import { useState } from 'react';
import { api } from '../../lib/api';
import { phoneCells } from '../../lib/phoneTable';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { Nothing, Status } from '../../ui/Page';
import { formatDateTime, formatIp } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { SingleSignOn } from './SingleSignOn';
import { ProgramAccess } from './ProgramAccess';
import { PolicyTab, useSecurity } from './SecurityPolicy';
import { PartsFrame } from '../../platform/PartsFrame';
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
  const { can } = useMeta(); const [params] = useSearchParams();
  if (!can('setup.customize') && !can('setup.users')) return <Stopped kind="refused" />;
  const views = [
    { key: 'policy', label: 'Policy', content: <PolicyTab /> },
    { key: 'single-sign-on', label: 'Single sign-on', content: <SingleSignOn /> },
    ...(can('setup.users') ? [{ key: 'member-access', label: 'Member access', content: <ProgramAccess /> }] : []),
    { key: 'people', label: 'Users', content: <section className="pg-sheet"><PeopleTab /></section> },
    { key: 'history', label: 'Sign-in history', content: <section className="pg-sheet"><HistoryTab /></section> },
    { key: 'after-hours', label: 'After-hours access', content: <section className="pg-sheet"><AfterHoursTab /></section> },
  ];
  const open = views.find((v) => v.key === params.get('tab')) ?? views[0]!;
  return <PartsFrame title="Security" by="tab" views={views.map(({ key, label }) => ({ key, label }))} bare>{open.content}</PartsFrame>;
}

function PeopleTab() {
  const { meta, can } = useMeta(); const phone = useSize() === 'phone';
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
      <DataTable className="pg-rows" opens={{ to: (p) => `/workforce/staff/${p.id}?tab=access` }} rowKey="id" dataSource={rows} pagination={false} columns={[
        { title: 'User', key: 'n', render: (_, p) => <Link className="ss-row-link" to={`/workforce/staff/${p.id}?tab=access`}>{p.name}</Link> },
        { title: 'Signs in with', key: 't', render: (_, p) => { const second = p.passkeys ? 'passkey' : p.two_factor_enabled ? 'authenticator app' : ''; return p.sso ? <Status tone="good">{second ? `Single sign-on, ${second}` : 'Single sign-on'}</Status> : second ? <Status tone="good">{second === 'passkey' ? 'Passkey' : 'Authenticator app'}</Status> : <Status tone="none">Password only</Status>; } },
        { title: 'Status', key: 's', render: (_, p) => (p.locked_until ? <Status tone="bad">Locked until {when(p.locked_until)}</Status> : phone ? null : 'Can sign in') },
        { title: 'Email', dataIndex: 'email' },
        { title: 'Active sessions', dataIndex: 'sessions' },
        { title: 'Last sign-in', key: 'l', render: (_, p) => when(p.last_sign_in) },
        { title: 'Actions', key: 'a', render: (_, p) => { const items = can('setup.users') ? [
          ...(p.locked_until ? [{ key: 'unlock', label: 'Unlock', onClick: () => void unlock(p) }] : []),
          ...(p.sessions ? [{ key: 'out', label: 'Sign out everywhere', onClick: () => signOut(p) }] : []),
          ...(p.two_factor_enabled || p.passkeys > 0 || p.sso ? [{ key: 'reset', label: 'Reset sign-in', danger: true, onClick: () => reset(p) }] : []),
        ] : []; return items.length ? <Dropdown trigger={['click']} menu={{ items }}><Button type="text" aria-label={`Actions for ${p.name}`} icon={<Icon name="more" />} /></Dropdown> : null; } },
      ]} />
    </div>
  );
}

function HistoryTab() {
  const { meta } = useMeta();
  const [outcome, setOutcome] = useState<string | undefined>();
  const [userId, setUserId] = useState<string | undefined>();
  const { data, isPending, error } = useQuery({ queryKey: ['admin', 'sign-ins', outcome, userId], queryFn: () => api<{ events: SignIn[] }>(`/api/admin/sign-ins?${new URLSearchParams({ ...(outcome ? { outcome } : {}), ...(userId ? { userId } : {}) })}`) });
  const when = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: meta.agency.timezone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date(iso));
  const phone = useSize() === 'phone';
  const outcomeTag = (e: SignIn) => <Status tone={e.outcome === 'success' ? 'good' : e.outcome === 'failed' || e.outcome === 'locked' ? 'bad' : e.outcome === 'second_step' ? 'warn' : 'none'}>{{ success: 'Success', failed: 'Failed', second_step: 'Pending code', locked: 'Locked out', unlocked: 'Unlocked', signed_out: 'Signed out' }[e.outcome]}</Status>;
  const methodWords = (e: SignIn) => ({ password: 'Password', authenticator: 'Authenticator code', backup_code: 'Backup code', passkey: 'Passkey', text_code: 'Texted code', sso: 'Single sign-on', sign_out: 'Signed out', admin: 'Administrator' }[e.method] ?? 'Other');
  const whoOf = (e: SignIn) => e.user_name ?? e.email ?? '—';
  return (
    <div className="l-grid l-g12">
      <Space wrap>
        <Select allowClear placeholder="Outcome" value={outcome} onChange={setOutcome} options={[{ value: 'success', label: 'Success' }, { value: 'failed', label: 'Failed' }, { value: 'second_step', label: 'Pending code' }, { value: 'locked', label: 'Locked out' }, { value: 'unlocked', label: 'Unlocked' }, { value: 'signed_out', label: 'Signed out' }]} aria-label="Outcome" className="tk-filter" />
        <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="User" value={userId} onChange={setUserId} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} aria-label="User" className="tk-filter" />
      </Space>
      {error ? <Alert type="error" showIcon title="Could not load sign-in history." /> : (
        <div className="ss-list ss-list-embedded">
          <DataTable className="pg-rows" opens={null} rowKey="id" loading={isPending} showHeader={!phone} locale={{ emptyText: 'No sign-ins' }} dataSource={data?.events ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} columns={phone ? [
            { title: 'User', key: 'u', render: (_, e) => <div className="l-flex l-between l-mid l-g8"><div className="l-min0"><div className="l-strong">{whoOf(e)}</div><div className="l-quiet l-small">{when(e.at)} · {methodWords(e)}{e.detail && e.outcome === 'failed' ? ` · ${e.detail}` : ''}</div></div>{outcomeTag(e)}</div> },
          ] : [
            { title: 'User', key: 'u', render: (_, e) => <strong>{whoOf(e)}</strong> },
            { title: 'Outcome', key: 'o', render: (_, e) => <>{outcomeTag(e)}{e.outcome === 'failed' && e.detail && <div className="l-quiet l-small">{e.detail}</div>}</> },
            { title: 'Date and time', key: 'w', render: (_, e) => when(e.at) },
            { title: 'Method', key: 'm', render: (_, e) => methodWords(e) },
            ...(data?.events.some((e) => e.place) ? [{ title: 'Location', key: 'p', render: (_: unknown, e: SignIn) => e.place ?? 'Not known' }] : []),
            ...(data?.events.some((e) => e.ip) ? [{ title: 'IP address', key: 'ip', render: (_: unknown, e: SignIn) => formatIp(e.ip) || 'Not known' }] : []),
            { title: 'Device', key: 'd', render: (_, e) => device(e.user_agent) },
          ]} />
        </div>
      )}
    </div>
  );
}

interface AfterHours { id: string; user_name: string | null; at: string; until: string; reason: string; ip: string | null }
function AfterHoursTab() {
  const { data, isPending, error } = useQuery({ queryKey: ['admin', 'after-hours'], queryFn: () => act<{ uses: AfterHours[] }>('list_after_hours_access', {}) });
  if (error) return <Alert type="error" showIcon title="Could not load after-hours access." />;
  if (data && data.uses.length === 0) return <Nothing sign="clock" title="No after-hours access" action={<Link to="/admin/security">Open Policy</Link>}>When access hours under Policy ask for a reason, each use outside them is listed here with who, when and why.</Nothing>;
  return (
    <div className="ss-list ss-list-embedded">
      <DataTable className="pg-rows" opens={null} rowKey="id" loading={isPending} dataSource={data?.uses ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No after-hours access' }} columns={phoneCells<AfterHours>([
        { title: 'User', key: 'u', render: (_, r) => <strong>{r.user_name}</strong> }, { title: 'Started', key: 'a', render: (_, r) => formatDateTime(r.at) }, { title: 'Reason', dataIndex: 'reason' }, { title: 'IP address', dataIndex: 'ip', render: (ip: string | null) => formatIp(ip) },
      ])} />
    </div>
  );
}
