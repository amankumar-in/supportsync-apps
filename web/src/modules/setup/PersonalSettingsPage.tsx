// Settings: each person's own preferences, for every role (Admin holds the agency's configuration).
// Profile, password and sessions, notifications, calendar, signature and time away, language and region,
// appearance and connected accounts. What is chosen is saved at once; a form of words shows Save at the top once something changed.
// Precedents: the personal settings of Linear and Stripe: one white card for each question, the name at the left and the control at the right.
import { Stopped } from '../../platform/Stopped';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Select, Skeleton } from 'antd';
import { lazy, Suspense, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { useAppearance } from '../../lib/appearance';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { settingsFor } from '../../shell/nav';
import { Rows } from '../../ui/Cards';
import { Choose } from '../../ui/Choose';
import { Columns, Facts, Head, Notice, Page, Section, Side } from '../../ui/Page';
import { Row } from '../calendar/settings/common';
import { useSigningPin } from '../security/SigningPinCard';
import { DevicesCard } from './DevicesCard';
import { Passkeys, useMySignIn } from './PasskeysCard';
import { useTwoStep } from './TwoStepCard';
import '../calendar/_parts/settings.css';
import '../../styles/setup.css';

const NotificationPreferences = lazy(() => import('../messaging/NotificationsPage').then((m) => ({ default: m.NotificationPreferences })));
const MySettings = lazy(() => import('../messaging/MySettings').then((m) => ({ default: m.MySettings })));
const CalendarPreferences = lazy(() => import('../calendar/SettingsPage').then((m) => ({ default: m.CalendarPreferences })));
const RegionPreferences = lazy(() => import('../calendar/SettingsPage').then((m) => ({ default: m.RegionPreferences })));
const ConnectedAccounts = lazy(() => import('../calendar/SettingsPage').then((m) => ({ default: m.ConnectedAccounts })));

const SpellingSettings = lazy(() => import('./SpellingSettings').then((m) => ({ default: m.SpellingSettings })));
const TextPhrases = lazy(() => import('../clinical/notes/TextPhrases').then((m) => ({ default: m.TextPhrases })));

/** These parts have a button of their own in the head (Save, New text phrase), so they draw it themselves. */
const OWN_HEAD = ['profile', 'signature', 'phrases'];

export function PersonalSettingsPage() {
  const { section } = useParams();
  const { meta } = useMeta();
  const current = settingsFor(meta).find((s) => s.key === section);
  if (section && ['appearance', 'region', 'spelling'].includes(section)) return <Navigate to="/settings/preferences" replace />;
  if (!current) return <Navigate to="/settings/profile" replace />;
  return (
    <Page cards parts className="is-setup">
      {!OWN_HEAD.includes(current.key) && <Head title={current.label} tab={current.label} />}
      <Suspense fallback={<Skeleton active />}>
        {current.key === 'profile' && <Profile />}
        {current.key === 'security' && <Security />}
        {current.key === 'notifications' && <NotificationPreferences />}
        {current.key === 'calendar' && <CalendarPreferences />}
        {current.key === 'signature' && <MySettings />}
        {current.key === 'phrases' && <TextPhrases />}
        {current.key === 'preferences' && <><Appearance /><RegionPreferences /><SpellingSettings /></>}
        {current.key === 'accounts' && <ConnectedAccounts />}
      </Suspense>
    </Page>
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
  const [saving, setSaving] = useState(false); const [dirty, setDirty] = useState(false);
  const [form] = Form.useForm();
  if (isPending) return <Skeleton active />;
  if (error || !data) return <Stopped error={error} onRetry={() => void refetch()} />;
  const save = async (values: Partial<ProfileData>) => {
    setSaving(true);
    try {
      await api('/api/me/profile', { method: 'PATCH', json: { ...values, phone: values.phone || null } });
      await refetch(); await refresh(); setDirty(false);
      void message.success('Profile saved');
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  };
  return (
    <>
      <Head title="Profile" tab="Profile" actions={dirty && <Button type="primary" htmlType="submit" form="my-profile" loading={saving}>Save</Button>} />
      <Columns side={<Side title="Managed by your administrator"><Facts items={[['Email', data.email], ['Role', data.role], ['Job title', data.title ?? 'Not set'], ['Credentials', data.credentials ?? 'Not set'], ['Agency', data.agency]]} /></Side>}>
        <Section title="Personal details">
          <Form form={form} id="my-profile" layout="vertical" initialValues={data} onValuesChange={() => setDirty(true)} onFinish={(v) => void save(v)} requiredMark="optional" className="pg-asks">
            <Form.Item name="name" label="Full name" rules={[{ required: true, message: 'Full name is required.' }, { min: 2, message: 'Enter a valid full name.' }]}><Input maxLength={120} autoComplete="name" /></Form.Item>
            <Form.Item name="preferred_name" label="Preferred name"><Input maxLength={60} /></Form.Item>
            <Form.Item name="pronouns" label="Pronouns"><Select allowClear placeholder="Not shown" options={['she/her', 'he/him', 'they/them'].map((v) => ({ value: v, label: v }))} /></Form.Item>
            <Form.Item name="phone" label="Work phone"><Input maxLength={25} autoComplete="tel" inputMode="tel" /></Form.Item>
            <Form.Item name="extension" label="Extension"><Input maxLength={10} className="ss-input-short" /></Form.Item>
            <Form.Item name="languages_spoken" label="Languages spoken"><Select mode="multiple" maxCount={10} placeholder="Select languages" showSearch={{ optionFilterProp: 'label' }} options={(picklist('language')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          </Form>
        </Section>
      </Columns>
    </>
  );
}

// Precedent: Security of Mercury, Uber and Dropbox: each way to sign in is one row that says how it stands, with its one action at the right; what is typed is asked in a dialog.
function Security() {
  const { message, modal } = App.useApp(); const [params, setParams] = useSearchParams(); const [asking, setAsking] = useState(params.has('expired')); const mine = useMySignIn(); const client = useQueryClient(); const two = useTwoStep(); const pin = useSigningPin();
  const devices = () => client.invalidateQueries({ queryKey: ['devices', 'me'] }); const ends = mine.data?.password_expires_on;
  const changed = () => { setAsking(false); void message.success('Password changed. Other devices were signed out.'); void devices(); void mine.refetch(); setParams({}, { replace: true }); };
  const revokeOthers = () => modal.confirm({ title: 'Sign out all other devices?', content: 'This device stays signed in.', okText: 'Sign out others', okButtonProps: { danger: true }, onOk: async () => { await api('/api/auth/revoke-other-sessions', { json: {} }); void devices(); void message.success('Other devices signed out'); } });
  return (
    <>
      <Notice of={[
        params.has('expired') ? { tone: 'warn', title: 'Your password has expired', why: 'Change it to continue.', action: <Button type="primary" onClick={() => setAsking(true)}>Change password</Button> } : ends && { tone: 'warn', title: `Your password expires on ${formatDate(ends)}` },
        params.has('backup') && { tone: 'warn', title: 'You signed in with a backup code', why: 'If you no longer have your authenticator app or passkey, set up a new one here now.' },
        params.get('required') && !two.on && (mine.data?.app_allowed || mine.data?.app) && { tone: 'warn', title: 'Two-step verification is required', why: 'Set it up to keep using SupportSync.', action: two.setUp },
      ]} />
      <Section title="Signing in">
        <Rows label="Signing in" items={[
          { key: 'password', icon: 'lock', tone: 'none', title: 'Password', note: 'A new one signs you out of other devices.', end: <Button type="link" className="st-link" onClick={() => setAsking(true)}>Change password</Button> },
          ...(mine.data?.app_allowed || mine.data?.app ? [two.row] : []),
          pin.row,
        ]} />
      </Section>
      <Passkeys />
      <Section title="Devices" extra={<Button type="link" className="st-link" onClick={revokeOthers}>Sign out other devices</Button>}><DevicesCard /></Section>
      {asking && <ChangePassword onClose={() => setAsking(false)} onDone={changed} />}
      {two.dialogs}{pin.dialogs}
    </>
  );
}
function ChangePassword({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const change = async (v: { currentPassword: string; newPassword: string }) => {
    setBusy(true); setProblem(null);
    try { await api('/api/auth/change-password', { json: { currentPassword: v.currentPassword, newPassword: v.newPassword, revokeOtherSessions: true } }); onDone(); }
    catch (e) { if (e instanceof ApiError && /invalid password/i.test(e.message)) form.setFields([{ name: 'currentPassword', errors: ['The current password is incorrect.'] }]); else setProblem(e instanceof Error ? e.message : 'Could not change the password.'); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Change password" okText="Change password" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} width={440} destroyOnHidden>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" onFinish={(v) => void change(v)} requiredMark={false}>
        <Form.Item name="currentPassword" label="Current password" rules={[{ required: true, message: 'Current password is required.' }]}><Input.Password autoComplete="current-password" /></Form.Item>
        <Form.Item name="newPassword" label="New password" extra="At least 12 characters. It signs you out of other devices." rules={[{ required: true, message: 'New password is required.' }, { min: 12, message: 'Enter at least 12 characters.' }]}><Input.Password autoComplete="new-password" /></Form.Item>
        <Form.Item name="confirm" label="Confirm new password" dependencies={['newPassword']} rules={[{ required: true, message: 'Confirm new password is required.' }, ({ getFieldValue }) => ({ validator: (_, value) => (!value || getFieldValue('newPassword') === value ? Promise.resolve() : Promise.reject(new Error('Passwords don’t match.'))) })]}><Input.Password autoComplete="new-password" /></Form.Item>
      </Form>
    </Modal>
  );
}

function Appearance() {
  const settings = useAppearance();
  if (!settings) return null;
  return (
    <Section title="Appearance">
      <Row label="Theme" help="System follows your device."><Choose label="Theme" value={settings.appearance} onChange={settings.setAppearance} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]} /></Row>
      <Row label="Spacing" help="Compact shows more rows at once."><Choose label="Spacing" value={settings.compact ? 'compact' : 'comfortable'} onChange={(v) => settings.setCompact(v === 'compact')} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} /></Row>
    </Section>
  );
}
