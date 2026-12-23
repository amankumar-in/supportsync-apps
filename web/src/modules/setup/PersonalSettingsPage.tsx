// Settings: each person's own preferences, for every role (Admin holds the agency's configuration).
// Profile, password and sessions, notifications, calendar, signature and time away, language and region,
// appearance and connected accounts. Sections save as they change, except forms with a Save button.
import { DesktopOutlined, LogoutOutlined, MobileOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Descriptions, Form, Input, List, Radio, Result, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { lazy, Suspense, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { useAppearance } from '../../lib/appearance';
import { formatDate, formatDateTime, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { SETTINGS_SECTIONS } from '../../shell/nav';
import { SigningPinCard } from '../security/SigningPinCard';
import { TwoStepCard } from './TwoStepCard';

const NotificationPreferences = lazy(() => import('../messaging/NotificationsPage').then((m) => ({ default: m.NotificationPreferences })));
const MySettings = lazy(() => import('../messaging/MySettings').then((m) => ({ default: m.MySettings })));
const CalendarPreferences = lazy(() => import('../calendar/SettingsPage').then((m) => ({ default: m.CalendarPreferences })));
const RegionPreferences = lazy(() => import('../calendar/SettingsPage').then((m) => ({ default: m.RegionPreferences })));
const ConnectedAccounts = lazy(() => import('../calendar/SettingsPage').then((m) => ({ default: m.ConnectedAccounts })));

const TextPhrases = lazy(() => import('../clinical/notes/TextPhrases').then((m) => ({ default: m.TextPhrases })));

export function PersonalSettingsPage() {
  const { section } = useParams();
  const current = SETTINGS_SECTIONS.find((s) => s.key === section);
  if (!current) return <Navigate to="/settings/profile" replace />;
  return (
    <div className="ss-page ss-settings">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">{current.label}</Typography.Title>
        </div>
      </header>
      <Suspense fallback={<Skeleton active />}>
        {current.key === 'profile' && <Profile />}
        {current.key === 'security' && <Security />}
        {current.key === 'notifications' && <NotificationPreferences />}
        {current.key === 'calendar' && <CalendarPreferences />}
        {current.key === 'signature' && <MySettings />}
        {current.key === 'phrases' && <TextPhrases />}
        {current.key === 'region' && <RegionPreferences />}
        {current.key === 'appearance' && <Appearance />}
        {current.key === 'accounts' && <ConnectedAccounts />}
      </Suspense>
    </div>
  );
}

/** The old /account address. */
export function AccountRedirect() {
  return <Navigate to="/settings/profile" replace />;
}

interface ProfileData { name: string; email: string; title: string | null; credentials: string | null; role: string; agency: string; preferred_name: string | null; pronouns: string | null; phone: string | null; extension: string | null; languages_spoken: string[] }

function Profile() {
  const { message } = App.useApp();
  const { refresh, picklist } = useMeta();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['me', 'profile'], queryFn: () => api<ProfileData>('/api/me/profile') });
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  if (isPending) return <Skeleton active />;
  if (error || !data) return <Result status="warning" title="Could not load profile" extra={<Button onClick={() => void refetch()}>Retry</Button>} />;
  const save = async (values: Partial<ProfileData>) => {
    setSaving(true);
    try {
      await api('/api/me/profile', { method: 'PATCH', json: { ...values, phone: values.phone || null } });
      await refetch(); await refresh();
      void message.success('Profile saved');
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  };
  return (
    <Space orientation="vertical" size={16} className="ss-full">
      <Card title="Personal details">
        <Form form={form} layout="vertical" initialValues={data} onFinish={(v) => void save(v)} requiredMark="optional" className="ss-settings-form">
          <Form.Item name="name" label="Full name" rules={[{ required: true, message: 'Full name is required.' }, { min: 2, message: 'Enter a valid full name.' }]}><Input maxLength={120} autoComplete="name" /></Form.Item>
          <Form.Item name="preferred_name" label="Preferred name"><Input maxLength={60} /></Form.Item>
          <Form.Item name="pronouns" label="Pronouns"><Select allowClear placeholder="Not shown" options={['she/her', 'he/him', 'they/them'].map((v) => ({ value: v, label: v }))} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
          <Space wrap>
            <Form.Item name="phone" label="Work phone"><Input maxLength={25} autoComplete="tel" inputMode="tel" /></Form.Item>
            <Form.Item name="extension" label="Extension"><Input maxLength={10} className="ss-input-short" /></Form.Item>
          </Space>
          <Form.Item name="languages_spoken" label="Languages spoken"><Select mode="multiple" maxCount={10} placeholder="Select languages" showSearch={{ optionFilterProp: 'label' }} options={(picklist('language')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Button type="primary" htmlType="submit" loading={saving}>Save</Button>
        </Form>
      </Card>
      <Card title="Managed by your administrator">
        <Descriptions column={1} size="small" items={[
          { key: 'email', label: 'Email', children: data.email },
          { key: 'role', label: 'Role', children: data.role },
          { key: 'title', label: 'Job title', children: data.title ?? '—' },
          { key: 'cred', label: 'Credentials', children: data.credentials ?? '—' },
          { key: 'agency', label: 'Agency', children: data.agency },
        ]} />
      </Card>
    </Space>
  );
}

interface SessionRow { id: string; userAgent?: string | null; ipAddress?: string | null; createdAt: string; lastActiveAt: string; current: boolean }

const deviceName = (ua: string | null | undefined) => {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
};

function Security() {
  const { message, modal } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  // Only sessions that can still be used: the server drops expired, idle and over-12-hour ones.
  const sessions = useQuery({ queryKey: ['me', 'sessions'], queryFn: () => api<{ sessions: SessionRow[] }>('/api/me/sessions').then((r) => r.sessions) });
  const [params, setParams] = useSearchParams();
  const expires = useQuery({ queryKey: ['me', 'sign-in'], queryFn: () => api<{ password_expires_on: string | null }>('/api/me/sign-in') });
  const change = async (values: { currentPassword: string; newPassword: string }) => {
    setBusy(true);
    try {
      await api('/api/auth/change-password', { json: { currentPassword: values.currentPassword, newPassword: values.newPassword, revokeOtherSessions: true } });
      form.resetFields();
      void message.success('Password changed. Other devices were signed out.');
      void sessions.refetch(); void expires.refetch(); setParams({}, { replace: true });
    } catch (e) { void message.error(e instanceof ApiError && /invalid password/i.test(e.message) ? 'The current password is incorrect.' : e instanceof Error ? e.message : 'Could not change the password.'); } finally { setBusy(false); }
  };
  const revoke = (s: SessionRow) => modal.confirm({ title: `Sign out ${deviceName(s.userAgent)}?`, okText: 'Sign out', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/me/sessions/${s.id}/revoke`, { json: {} }); void sessions.refetch(); } });
  const revokeOthers = () => modal.confirm({ title: 'Sign out all other devices?', content: 'This device stays signed in.', okText: 'Sign out others', okButtonProps: { danger: true }, onOk: async () => { await api('/api/auth/revoke-other-sessions', { json: {} }); void sessions.refetch(); void message.success('Other devices signed out'); } });
  const list = [...(sessions.data ?? [])].sort((a, b) => (a.current ? -1 : b.current ? 1 : b.lastActiveAt.localeCompare(a.lastActiveAt)));
  return (
    <Space orientation="vertical" size={16} className="ss-full">
      {(params.has('expired') || expires.data?.password_expires_on) && <Alert type="warning" showIcon title={params.has('expired') ? 'Your password has expired. Change it to continue.' : `Your password expires on ${formatDate(expires.data!.password_expires_on)}.`} />}
      <Card title="Change password">
        <Form form={form} layout="vertical" onFinish={(v) => void change(v)} requiredMark={false} className="ss-settings-form">
          <Form.Item name="currentPassword" label="Current password" rules={[{ required: true, message: 'Current password is required.' }]}><Input.Password autoComplete="current-password" /></Form.Item>
          <Form.Item name="newPassword" label="New password" extra="Changing your password signs you out of other devices." rules={[{ required: true, message: 'New password is required.' }, { min: 12, message: 'Enter at least 12 characters.' }]}><Input.Password autoComplete="new-password" /></Form.Item>
          <Form.Item name="confirm" label="Confirm new password" dependencies={['newPassword']} rules={[{ required: true, message: 'Confirm new password is required.' }, ({ getFieldValue }) => ({ validator: (_, value) => (!value || getFieldValue('newPassword') === value ? Promise.resolve() : Promise.reject(new Error('Passwords don\'t match.'))) })]}><Input.Password autoComplete="new-password" /></Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Change password</Button>
        </Form>
      </Card>
      <TwoStepCard />
      <SigningPinCard />
      <Card title="Active sessions" extra={list.length > 1 ? <Button icon={<LogoutOutlined />} onClick={revokeOthers}>Sign out other devices</Button> : null}>
        {sessions.isPending ? <Skeleton active /> : sessions.error ? <Alert type="error" showIcon title="Could not load active sessions." /> : (
          <List dataSource={list} renderItem={(s) => (
            <List.Item actions={s.current ? [<Tag key="this" color="green">This device</Tag>] : [<Button key="out" size="small" danger onClick={() => revoke(s)}>Sign out</Button>]}>
              <List.Item.Meta avatar={/iPhone|Android|iPad/.test(s.userAgent ?? '') ? <MobileOutlined /> : <DesktopOutlined />} title={deviceName(s.userAgent)}
                description={<span>{s.ipAddress ? `${s.ipAddress} · ` : ''}Last active <span title={formatDateTime(s.lastActiveAt)}>{fromNow(s.lastActiveAt)}</span> · signed in {formatDateTime(s.createdAt)}</span>} />
            </List.Item>
          )} />
        )}
      </Card>
    </Space>
  );
}

function Appearance() {
  const settings = useAppearance();
  if (!settings) return null;
  return (
    <Card>
      <Form layout="vertical" className="ss-settings-form">
        <Form.Item label="Theme">
          <Radio.Group value={settings.appearance} onChange={(e) => settings.setAppearance(e.target.value)} optionType="button" buttonStyle="solid" options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]} />
        </Form.Item>
        <Form.Item label="Spacing">
          <Radio.Group value={settings.compact ? 'compact' : 'comfortable'} onChange={(e) => settings.setCompact(e.target.value === 'compact')} optionType="button" buttonStyle="solid" options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
        </Form.Item>
      </Form>
    </Card>
  );
}
