// Settings: each person's own preferences, for every role (Admin holds the agency's configuration).
// Profile, password and sessions, notifications, calendar, signature and time away, language and region,
// appearance and connected accounts. Sections save as they change, except forms with a Save button.
import { DesktopOutlined, LogoutOutlined, MobileOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Descriptions, Form, Input, List, Radio, Result, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { lazy, Suspense, useState } from 'react';
import { Navigate, useParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { useAppearance } from '../../lib/appearance';
import { formatDateTime, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { SETTINGS_SECTIONS } from '../../shell/nav';

const NotificationPreferences = lazy(() => import('../messaging/NotificationsPage').then((m) => ({ default: m.NotificationPreferences })));
const MySettings = lazy(() => import('../messaging/MySettings').then((m) => ({ default: m.MySettings })));
const CalendarPreferences = lazy(() => import('../calendar/SettingsPage').then((m) => ({ default: m.CalendarPreferences })));
const RegionPreferences = lazy(() => import('../calendar/SettingsPage').then((m) => ({ default: m.RegionPreferences })));
const ConnectedAccounts = lazy(() => import('../calendar/SettingsPage').then((m) => ({ default: m.ConnectedAccounts })));

const DESCRIPTIONS: Record<string, string> = {
  profile: 'How your name and contact details appear to colleagues.',
  security: 'Your password and the devices signed in to your account.',
  notifications: 'Which alerts you get, and by in-app, email or browser notification.',
  calendar: 'Default view, reminders, keyboard shortcuts, and sharing for your calendars.',
  signature: 'Your email and message signature, and an out-of-office period with a colleague to cover.',
  region: 'Time zone, time format and first day of the week.',
  appearance: 'Light or dark theme and spacing on this device.',
  accounts: 'Google Calendar and Microsoft Outlook connections.',
};

export function PersonalSettingsPage() {
  const { section } = useParams();
  const current = SETTINGS_SECTIONS.find((s) => s.key === section);
  if (!current) return <Navigate to="/settings/profile" replace />;
  return (
    <div className="ss-page ss-settings">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">{current.label}</Typography.Title>
          <Typography.Text type="secondary">{DESCRIPTIONS[current.key]}</Typography.Text>
        </div>
      </header>
      <Suspense fallback={<Skeleton active />}>
        {current.key === 'profile' && <Profile />}
        {current.key === 'security' && <Security />}
        {current.key === 'notifications' && <NotificationPreferences />}
        {current.key === 'calendar' && <CalendarPreferences />}
        {current.key === 'signature' && <MySettings />}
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
  if (error || !data) return <Result status="warning" title="Your profile could not be loaded." extra={<Button onClick={() => void refetch()}>Try again</Button>} />;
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
          <Form.Item name="name" label="Full name" rules={[{ required: true, message: 'Enter your full name.' }, { min: 2, message: 'Enter your full name.' }]}><Input maxLength={120} autoComplete="name" /></Form.Item>
          <Form.Item name="preferred_name" label="Preferred name" extra="Shown to colleagues in chat and on the calendar."><Input maxLength={60} /></Form.Item>
          <Form.Item name="pronouns" label="Pronouns"><Select allowClear placeholder="Not shown" options={['she/her', 'he/him', 'they/them'].map((v) => ({ value: v, label: v }))} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
          <Space wrap>
            <Form.Item name="phone" label="Work phone"><Input maxLength={25} autoComplete="tel" inputMode="tel" /></Form.Item>
            <Form.Item name="extension" label="Extension"><Input maxLength={10} className="ss-input-short" /></Form.Item>
          </Space>
          <Form.Item name="languages_spoken" label="Languages you speak with members" extra="Used by Find a time to match members who need a language."><Select mode="multiple" maxCount={10} placeholder="Choose languages" showSearch={{ optionFilterProp: 'label' }} options={(picklist('language')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Button type="primary" htmlType="submit" loading={saving}>Save</Button>
        </Form>
      </Card>
      <Card title="Managed by your administrator">
        <Descriptions column={1} size="small" items={[
          { key: 'email', label: 'Sign-in email', children: data.email },
          { key: 'role', label: 'Role', children: data.role },
          { key: 'title', label: 'Job title', children: data.title ?? '—' },
          { key: 'cred', label: 'Credentials', children: data.credentials ?? '—' },
          { key: 'agency', label: 'Agency', children: data.agency },
        ]} />
        <Typography.Paragraph type="secondary" className="ss-gap-top">Credentials appear on notes and claims, so an administrator maintains them under Admin › Users and teams.</Typography.Paragraph>
      </Card>
    </Space>
  );
}

interface SessionRow { id: string; token: string; userAgent?: string | null; ipAddress?: string | null; createdAt: string; updatedAt: string; expiresAt: string }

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
  const sessions = useQuery({ queryKey: ['me', 'sessions'], queryFn: () => api<SessionRow[]>('/api/auth/list-sessions') });
  const current = useQuery({ queryKey: ['me', 'session'], queryFn: () => api<{ session: { token: string } | null }>('/api/auth/get-session') });
  const change = async (values: { currentPassword: string; newPassword: string }) => {
    setBusy(true);
    try {
      await api('/api/auth/change-password', { json: { currentPassword: values.currentPassword, newPassword: values.newPassword, revokeOtherSessions: true } });
      form.resetFields();
      void message.success('Password changed. Other devices were signed out.');
      void sessions.refetch();
    } catch (e) { void message.error(e instanceof ApiError && e.status === 400 ? 'The current password is incorrect, or the new one is too short.' : e instanceof Error ? e.message : 'Could not change the password.'); } finally { setBusy(false); }
  };
  const revoke = (s: SessionRow) => modal.confirm({ title: `Sign out ${deviceName(s.userAgent)}?`, okText: 'Sign out', okButtonProps: { danger: true }, onOk: async () => { await api('/api/auth/revoke-session', { json: { token: s.token } }); void sessions.refetch(); } });
  const revokeOthers = () => modal.confirm({ title: 'Sign out all other devices?', content: 'This device stays signed in.', okText: 'Sign out others', okButtonProps: { danger: true }, onOk: async () => { await api('/api/auth/revoke-other-sessions', { json: {} }); void sessions.refetch(); void message.success('Other devices signed out'); } });
  const myToken = current.data?.session?.token;
  const list = [...(sessions.data ?? [])].sort((a, b) => (a.token === myToken ? -1 : b.token === myToken ? 1 : b.updatedAt.localeCompare(a.updatedAt)));
  return (
    <Space orientation="vertical" size={16} className="ss-full">
      <Card title="Change password">
        <Form form={form} layout="vertical" onFinish={(v) => void change(v)} requiredMark={false} className="ss-settings-form">
          <Form.Item name="currentPassword" label="Current password" rules={[{ required: true, message: 'Enter your current password.' }]}><Input.Password autoComplete="current-password" /></Form.Item>
          <Form.Item name="newPassword" label="New password" extra="At least 12 characters. Changing it signs out your other devices." rules={[{ required: true, message: 'Choose a new password.' }, { min: 12, message: 'Use at least 12 characters.' }]}><Input.Password autoComplete="new-password" /></Form.Item>
          <Form.Item name="confirm" label="Confirm new password" dependencies={['newPassword']} rules={[{ required: true, message: 'Confirm the new password.' }, ({ getFieldValue }) => ({ validator: (_, value) => (!value || getFieldValue('newPassword') === value ? Promise.resolve() : Promise.reject(new Error('The passwords do not match.'))) })]}><Input.Password autoComplete="new-password" /></Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>Change password</Button>
        </Form>
      </Card>
      <Card title="Where you're signed in" extra={list.length > 1 ? <Button icon={<LogoutOutlined />} onClick={revokeOthers}>Sign out other devices</Button> : null}>
        {sessions.isPending ? <Skeleton active /> : sessions.error ? <Alert type="error" showIcon title="Active sessions could not be loaded." /> : (
          <List dataSource={list} renderItem={(s) => (
            <List.Item actions={s.token === myToken ? [<Tag key="this" color="green">This device</Tag>] : [<Button key="out" size="small" danger onClick={() => revoke(s)}>Sign out</Button>]}>
              <List.Item.Meta avatar={/iPhone|Android|iPad/.test(s.userAgent ?? '') ? <MobileOutlined /> : <DesktopOutlined />} title={deviceName(s.userAgent)}
                description={<span>{s.ipAddress ? `${s.ipAddress} · ` : ''}Last active <span title={formatDateTime(s.updatedAt)}>{fromNow(s.updatedAt)}</span> · signed in {formatDateTime(s.createdAt)}</span>} />
            </List.Item>
          )} />
        )}
        <Typography.Paragraph type="secondary" className="ss-gap-top">For HIPAA, you are signed out after 30 minutes without activity, and every session ends after 12 hours.</Typography.Paragraph>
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
        <Form.Item label="Theme" extra="Saved on this device.">
          <Radio.Group value={settings.appearance} onChange={(e) => settings.setAppearance(e.target.value)} optionType="button" buttonStyle="solid" options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'Match my device' }]} />
        </Form.Item>
        <Form.Item label="Spacing" extra="Compact fits more rows on screen.">
          <Radio.Group value={settings.compact ? 'compact' : 'comfortable'} onChange={(e) => settings.setCompact(e.target.value === 'compact')} optionType="button" buttonStyle="solid" options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
        </Form.Item>
      </Form>
    </Card>
  );
}
