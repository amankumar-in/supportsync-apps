// Admin › Security › Policy: two-step verification, passwords, lockout, sessions and the hours staff may sign in.
// Precedent: the Okta and Salesforce password policy and login hours pages.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, InputNumber, Radio, Select, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { TimeInput, UserInput } from '../../platform/FieldInput';
import { Section } from '../../ui/Page';
import { zoneName } from '../calendar/time';

type Range = { from: string; to: string } | null;
export interface AccessHours { mode: 'reason' | 'block'; days: Range[]; exemptRoles: string[]; exemptUsers: string[] }
export interface Policy {
  minPasswordLength: number; idleMinutes: number; idleMinutesPhone: number | null; warnSeconds: number; maxHours: number; requireTwoStep: 'off' | 'admins' | 'everyone';
  passwordHistory: number; passwordExpiryDays: number | null; lockoutAttempts: number; lockoutMinutes: number; signingCheck: 'each' | 'minutes' | 'off'; signingMinutes: number; accessHours: AccessHours | null; passwordSignIn: boolean; adminDeviceKeys: boolean; usOnly: boolean;
}
export interface Person { id: string; two_factor_enabled: boolean | null; sso?: boolean; passkeys: number; sessions: number; last_sign_in: string | null; locked_until: string | null }
interface Answer { policy: Policy; people: Person[]; always: boolean; canEdit: boolean; roles: Array<{ id: string; name: string; admin: boolean }> }
export const useSecurity = () => useQuery({ queryKey: ['admin', 'security'], queryFn: () => api<Answer>('/api/admin/security') });

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const WORKWEEK: Range[] = DAYS.map((_, i) => (i > 0 && i < 6 ? { from: '07:00', to: '19:00' } : null));

export function PolicyTab() {
  const { message } = App.useApp();
  const { data, isPending, refetch } = useSecurity();
  const [saving, setSaving] = useState<string | null>(null);
  if (isPending || !data) return <Skeleton active />;
  const on = data.people.filter((p) => p.two_factor_enabled || p.passkeys).length;
  const save = async (part: string, values: Partial<Policy>) => {
    setSaving(part);
    try { await api('/api/admin/security', { method: 'PUT', json: values }); await refetch(); void message.success('Security policy saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(null); }
  };
  return (
    <>
      <Section title="Sign-in and passwords">
        <Form layout="vertical" className="pg-asks" disabled={!data.canEdit} initialValues={{ ...data.policy, expires: data.policy.passwordExpiryDays !== null, passwordExpiryDays: data.policy.passwordExpiryDays ?? 90 }}
          onFinish={({ expires, passwordExpiryDays, ...v }) => void save('sign-in', { ...v, passwordExpiryDays: expires ? passwordExpiryDays : null })}>
          <Form.Item name="requireTwoStep" label="Require a passkey or two-step verification" extra={`${data.always ? 'Always on at agencies with real records. ' : ''}${on} of ${data.people.length} active ${data.people.length === 1 ? 'user has' : 'users have'} one.${data.always || data.policy.requireTwoStep !== 'off' ? ' Users without one can only open the setup screen.' : ''}`}>
            <Radio.Group disabled={data.always || !data.canEdit} optionType="button" buttonStyle="solid" options={[{ value: 'off', label: 'Optional' }, { value: 'admins', label: 'Administrators' }, { value: 'everyone', label: 'Everyone' }]} />
          </Form.Item>
          {data.always && <Form.Item name="passwordSignIn" valuePropName="checked" extra="For staff whose device cannot use a passkey. The passkey stays the first choice on the sign-in page."><Checkbox>Allow a password with an authenticator app</Checkbox></Form.Item>}
          <Form.Item name="adminDeviceKeys" valuePropName="checked" extra="A passkey that is copied to other devices is then not enough for them."><Checkbox>Administrators need a passkey that stays on one device</Checkbox></Form.Item>
          <Form.Item name="usOnly" valuePropName="checked" extra="Administrators are told when a sign-in from another country is refused."><Checkbox>Staff sign in only from the United States</Checkbox></Form.Item>
          <Form.Item name="minPasswordLength" label="Minimum password length" rules={[{ required: true, message: 'Minimum password length is required.' }]} extra="Passwords found in public data breaches are always refused."><InputNumber min={12} max={64} precision={0} className="sec-number" suffix="characters" /></Form.Item>
          <Form.Item name="passwordHistory" label="Previous passwords that cannot be reused" rules={[{ required: true, message: 'Previous passwords that cannot be reused is required.' }]}><InputNumber min={0} max={24} precision={0} className="sec-number" /></Form.Item>
          <Form.Item name="expires" valuePropName="checked"><Checkbox>Passwords expire</Checkbox></Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.expires !== b.expires}>{({ getFieldValue }) => (getFieldValue('expires') ? <Form.Item name="passwordExpiryDays" label="Password lifetime" rules={[{ required: true, message: 'Password lifetime is required.' }]} extra="Staff are reminded 14 days before."><InputNumber min={30} max={365} precision={0} className="sec-number" suffix="days" /></Form.Item> : null)}</Form.Item>
          <Form.Item name="lockoutAttempts" label="Failed attempts before a user is locked out" rules={[{ required: true, message: 'Failed attempts before a user is locked out is required.' }]}><InputNumber min={3} max={10} precision={0} className="sec-number" /></Form.Item>
          <Form.Item name="lockoutMinutes" label="Lockout length" rules={[{ required: true, message: 'Lockout length is required.' }]}><InputNumber min={15} max={1440} precision={0} className="sec-number" suffix="minutes" /></Form.Item>
          <Form.Item name="idleMinutes" label="Lock SupportSync after inactivity" rules={[{ required: true, message: 'Lock SupportSync after inactivity is required.' }]}><InputNumber min={5} max={15} precision={0} className="sec-number" suffix="minutes" /></Form.Item>
          <Form.Item name="idleMinutesPhone" label="On phones and tablets" extra="Empty: the same as on a computer."><InputNumber min={2} max={15} precision={0} className="sec-number" suffix="minutes" /></Form.Item>
          <Form.Item name="warnSeconds" label="Warn before the lock" rules={[{ required: true, message: 'Warn before the lock is required.' }]}><InputNumber min={20} max={120} precision={0} className="sec-number" suffix="seconds" /></Form.Item>
          <Form.Item name="maxHours" label="Maximum session length" rules={[{ required: true, message: 'Maximum session length is required.' }]}><InputNumber min={1} max={12} precision={0} className="sec-number" suffix="hours" /></Form.Item>
          <Form.Item name="signingCheck" label="Password or PIN when signing"><Radio.Group options={[{ value: 'each', label: 'Every signature' }, { value: 'minutes', label: 'Once per time window' }, { value: 'off', label: 'Not asked' }]} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.signingCheck !== b.signingCheck}>{({ getFieldValue }) => (getFieldValue('signingCheck') === 'minutes' ? <Form.Item name="signingMinutes" label="Ask again after" rules={[{ required: true, message: 'Ask again after is required.' }]}><InputNumber min={5} max={60} precision={0} className="sec-number" suffix="minutes" /></Form.Item> : null)}</Form.Item>
          {data.canEdit && <div className="pg-asks-end"><Button type="primary" htmlType="submit" loading={saving === 'sign-in'}>Save</Button></div>}
        </Form>
      </Section>
      <HoursCard key={JSON.stringify(data.policy.accessHours)} hours={data.policy.accessHours} roles={data.roles} canEdit={data.canEdit} saving={saving === 'hours'} save={(accessHours) => void save('hours', { accessHours })} />
    </>
  );
}

function HoursCard({ hours, roles, canEdit, saving, save }: { hours: AccessHours | null; roles: Answer['roles']; canEdit: boolean; saving: boolean; save: (h: AccessHours | null) => void }) {
  const { meta } = useMeta();
  const [mode, setMode] = useState<'off' | 'reason' | 'block'>(hours?.mode ?? 'off');
  const [days, setDays] = useState<Range[]>(hours?.days ?? WORKWEEK);
  const [exemptRoles, setRoles] = useState(hours?.exemptRoles ?? []); const [exemptUsers, setUsers] = useState(hours?.exemptUsers ?? []);
  const set = (i: number, value: Range) => setDays(days.map((d, n) => (n === i ? value : d)));
  const wrong = mode !== 'off' && days.some((d) => d && (!d.from || !d.to || d.from === d.to));
  return (
    <Section title="Access hours">
      <Form layout="vertical" className="pg-asks" disabled={!canEdit} onFinish={() => save(mode === 'off' ? null : { mode, days, exemptRoles, exemptUsers })}>
        <Form.Item label="Outside these hours"><Radio.Group optionType="button" buttonStyle="solid" value={mode} onChange={(e) => setMode(e.target.value)} options={[{ value: 'off', label: 'No limit' }, { value: 'reason', label: 'Ask for a reason' }, { value: 'block', label: 'No access' }]} /></Form.Item>
        {mode !== 'off' && <>
          <div className="l-grid l-g8 l-mb8">
            {ORDER.map((i) => { const d = days[i] ?? null; return (
              <div key={i} className="sec-hours-row">
                <Checkbox checked={Boolean(d)} onChange={(e) => set(i, e.target.checked ? { from: '07:00', to: '19:00' } : null)}>{DAYS[i]}</Checkbox>
                {d ? <span className="sec-hours-times"><TimeInput value={d.from} onChange={(v) => set(i, { ...d, from: v ?? '' })} /><span>to</span><TimeInput value={d.to} onChange={(v) => set(i, { ...d, to: v ?? '' })} /></span> : <Typography.Text type="secondary">No access</Typography.Text>}
              </div>); })}
          </div>
          <p className="sec-note">Times are in {zoneName(meta.agency.timezone)}. If the end is earlier than the start, the hours run past midnight.</p>
          {wrong && <Typography.Paragraph type="danger">Enter a start and an end for each day.</Typography.Paragraph>}
          <Form.Item label="Roles with no limit" extra="Administrators never have a limit."><Select mode="multiple" value={exemptRoles} onChange={setRoles} showSearch={{ optionFilterProp: 'label' }} options={roles.filter((r) => !r.admin).map((r) => ({ value: r.id, label: r.name }))} /></Form.Item>
          <Form.Item label="Users with no limit"><UserInput multiple value={exemptUsers} onChange={(v) => setUsers((v as string[] | null) ?? [])} /></Form.Item>
        </>}
        {canEdit && <div className="pg-asks-end"><Button type="primary" htmlType="submit" loading={saving} disabled={wrong}>Save</Button></div>}
      </Form>
    </Section>
  );
}
