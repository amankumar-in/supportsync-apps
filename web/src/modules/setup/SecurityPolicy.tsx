// Admin › Security › Policy: two-step verification, passwords, lockout, sessions and the hours staff may sign in.
// Precedent: the Okta and Salesforce password policy and login hours pages.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, InputNumber, Radio, Select, Skeleton, Switch, Typography } from 'antd';
import { cloneElement, useState, type ReactElement, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { TimeInput, UserInput } from '../../platform/FieldInput';
import { zoneName } from '../calendar/time';
import { Section } from '../../ui/Page';
import { GroupsEdit, Shown, useReading } from '../../ui/reading';
import '../../styles/security.css';

type Range = { from: string; to: string } | null;
export interface AccessHours { mode: 'reason' | 'block'; days: Range[]; exemptRoles: string[]; exemptUsers: string[] }
export interface Policy {
  minPasswordLength: number; idleMinutes: number; idleMinutesPhone: number | null; warnSeconds: number; maxHours: number; requireTwoStep: 'off' | 'admins' | 'everyone';
  passwordHistory: number; passwordExpiryDays: number | null; lockoutAttempts: number; lockoutMinutes: number; signingCheck: 'each' | 'minutes' | 'off'; signingMinutes: number; accessHours: AccessHours | null; passwordSignIn: boolean; adminDeviceKeys: boolean; usOnly: boolean;
}
export interface Person { id: string; two_factor_enabled: boolean | null; sso?: boolean; passkeys: number; sessions: number; last_sign_in: string | null; locked_until: string | null }
interface Answer { policy: Policy; people: Person[]; always: boolean; canEdit: boolean; roles: Array<{ id: string; name: string; admin: boolean }> }
export const useSecurity = () => useQuery({ queryKey: ['admin', 'security'], queryFn: () => api<Answer>('/api/admin/security') });

// "19:00" as the clock is read here.
const clockWords = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h! + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`; };

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const WORKWEEK: Range[] = DAYS.map((_, i) => (i > 0 && i < 6 ? { from: '07:00', to: '19:00' } : null));

/** Cancel and Save, side by side at the foot of a group. They are not there while the group is read. */
function Foot({ cancel, saving, wrong }: { cancel: () => void; saving: boolean; wrong?: boolean }) {
  if (useReading()) return null;
  return <div className="l-flex l-end l-g8 ss-gap-top"><Button type="text" onClick={cancel}>Cancel</Button><Button type="primary" htmlType="submit" loading={saving} disabled={wrong}>Save</Button></div>;
}

/** One setting: what it is and why on the left, what is set on the right. A wide one takes its own line on a phone. */
function SetRow({ label, help, wide, children }: { label: ReactNode; help?: ReactNode; wide?: boolean; children: ReactNode }) {
  return <div className={wide ? 'sec-row is-wide' : 'sec-row'}><div className="l-min0"><div className="l-strong">{label}</div>{help && <div className="l-quiet l-small">{help}</div>}</div><div className="sec-row-value">{children}</div></div>;
}

/** A control of the form, or what is set as words while its group is read. The form hands its value to this, which hands it on. */
function Reads({ words, fixed, children, ...field }: { /** This person may not change it: no Edit is offered for it. */ fixed?: boolean; words: (value: unknown) => string; children: ReactElement; value?: unknown; checked?: boolean }) {
  const reading = useReading();
  return reading ? <Shown fixed={fixed}>{words('checked' in field ? field.checked : field.value)}</Shown> : cloneElement(children, field);
}
const chosen = (options: Array<{ value: string; label: string }>) => (v: unknown) => options.find((o) => o.value === v)?.label ?? 'Not set';
const TWO_STEP = [{ value: 'off', label: 'Optional' }, { value: 'admins', label: 'Administrators' }, { value: 'everyone', label: 'Everyone' }];
const SIGNING = [{ value: 'each', label: 'Every signature' }, { value: 'minutes', label: 'Once per time window' }, { value: 'off', label: 'Not asked' }];

export function PolicyTab() {
  const { message } = App.useApp();
  const { data, isPending, refetch } = useSecurity();
  const [saving, setSaving] = useState<string | null>(null);
  // A group is drawn anew after its Save or Cancel: it reads again, with what is on file.
  const [drawn, setDrawn] = useState<Record<string, number>>({});
  const again = (part: string) => setDrawn((d) => ({ ...d, [part]: (d[part] ?? 0) + 1 }));
  if (isPending || !data) return <Skeleton active />;
  const on = data.people.filter((p) => p.two_factor_enabled || p.passkeys).length;
  const save = async (part: string, values: Partial<Policy>) => {
    setSaving(part);
    try { await api('/api/admin/security', { method: 'PUT', json: values }); await refetch(); again(part); void message.success('Security policy saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(null); }
  };
  const initial = { ...data.policy, expires: data.policy.passwordExpiryDays !== null, passwordExpiryDays: data.policy.passwordExpiryDays ?? 90 };
  // Each group reads as words and has one Edit (ui/reading.tsx); it saves its own settings and no others.
  const group = (part: string, title: string, rows: ReactNode) => (
    <Section key={`${part}-${drawn[part] ?? 0}`} title={title} ownFoot>
      <Form disabled={!data.canEdit} initialValues={initial} onFinish={({ expires, passwordExpiryDays, ...v }: Partial<Policy> & { expires?: boolean }) => void save(part, { ...v, ...(expires === undefined ? {} : { passwordExpiryDays: expires ? passwordExpiryDays : null }) })}>
        {rows}
        {data.canEdit && <Foot cancel={() => again(part)} saving={saving === part} />}
      </Form>
    </Section>
  );
  const onOff = (name: string, label: string, help?: string) => <SetRow label={label} help={help}><Form.Item name={name} valuePropName="checked" noStyle><Reads fixed={!data.canEdit} words={(v) => (v ? 'On' : 'Off')}><Switch aria-label={label} /></Reads></Form.Item></SetRow>;
  const number = (name: string, label: string, min: number, max: number, suffix?: string, help?: string, needed = true) => <SetRow label={label} help={help}><Form.Item name={name} rules={needed ? [{ required: true, message: `${label} is required.` }] : []} noStyle><Reads fixed={!data.canEdit} words={(v) => (v === null || v === undefined ? (needed ? 'Not set' : 'Same as a computer') : suffix ? `${v} ${suffix}` : String(v))}><InputNumber aria-label={label} min={min} max={max} precision={0} className="sec-number" suffix={suffix} /></Reads></Form.Item></SetRow>;
  return (
    <GroupsEdit value>
      {group('sign-in', 'Signing in', <>
        <SetRow wide label="Passkey or two-step verification" help={`${on} of ${data.people.length} active ${data.people.length === 1 ? 'user has' : 'users have'} one.${data.always ? ' Always on at agencies with real records.' : ''}${data.always || data.policy.requireTwoStep !== 'off' ? ' Users without one can only open the setup screen.' : ''}`}>
          <Form.Item name="requireTwoStep" noStyle><Reads fixed={!data.canEdit} words={chosen(TWO_STEP)}><Radio.Group disabled={data.always || !data.canEdit} optionType="button" buttonStyle="solid" options={TWO_STEP} /></Reads></Form.Item>
        </SetRow>
        {data.always && onOff('passwordSignIn', 'Allow a password with an authenticator app', 'For staff whose device cannot use a passkey. The passkey stays the first choice.')}
        {onOff('adminDeviceKeys', 'Administrators’ passkeys stay on one device', 'A passkey copied to other devices is then not enough for them.')}
        {onOff('usOnly', 'Sign in only from the United States', 'Administrators are told when a sign-in from another country is refused.')}
      </>)}
      {group('passwords', 'Passwords', <>
        {number('minPasswordLength', 'Minimum password length', 12, 64, 'characters', 'Passwords found in public data breaches are always refused.')}
        {number('passwordHistory', 'Previous passwords that cannot be reused', 0, 24)}
        {onOff('expires', 'Passwords expire')}
        <Form.Item noStyle shouldUpdate={(a, b) => a.expires !== b.expires}>{({ getFieldValue }) => (getFieldValue('expires') ? number('passwordExpiryDays', 'Password lifetime', 30, 365, 'days', 'Staff are reminded 14 days before.') : null)}</Form.Item>
      </>)}
      {group('sessions', 'Lockout and screen lock', <>
        {number('lockoutAttempts', 'Failed attempts before a user is locked out', 3, 10)}
        {number('lockoutMinutes', 'Lockout length', 15, 1440, 'minutes')}
        {number('idleMinutes', 'Lock after inactivity', 5, 15, 'minutes')}
        {number('idleMinutesPhone', 'On phones and tablets', 2, 15, 'minutes', 'Empty: the same as on a computer.', false)}
        {number('warnSeconds', 'Warn before the lock', 20, 120, 'seconds')}
        {number('maxHours', 'Maximum session length', 1, 12, 'hours')}
      </>)}
      {group('signing', 'Signing records', <>
        <SetRow wide label="Password or PIN when signing"><Form.Item name="signingCheck" noStyle><Reads fixed={!data.canEdit} words={chosen(SIGNING)}><Radio.Group options={SIGNING} /></Reads></Form.Item></SetRow>
        <Form.Item noStyle shouldUpdate={(a, b) => a.signingCheck !== b.signingCheck}>{({ getFieldValue }) => (getFieldValue('signingCheck') === 'minutes' ? number('signingMinutes', 'Ask again after', 5, 60, 'minutes') : null)}</Form.Item>
      </>)}
      <HoursCard key={`${drawn.hours ?? 0}-${JSON.stringify(data.policy.accessHours)}`} cancel={() => again('hours')} hours={data.policy.accessHours} roles={data.roles} canEdit={data.canEdit} saving={saving === 'hours'} save={(accessHours) => void save('hours', { accessHours })} />
    </GroupsEdit>
  );
}

function HoursCard({ hours, roles, canEdit, saving, save, cancel }: { cancel: () => void; hours: AccessHours | null; roles: Answer['roles']; canEdit: boolean; saving: boolean; save: (h: AccessHours | null) => void }) {
  const { meta } = useMeta();
  const [mode, setMode] = useState<'off' | 'reason' | 'block'>(hours?.mode ?? 'off');
  const [days, setDays] = useState<Range[]>(hours?.days ?? WORKWEEK);
  const [exemptRoles, setRoles] = useState(hours?.exemptRoles ?? []); const [exemptUsers, setUsers] = useState(hours?.exemptUsers ?? []);
  const set = (i: number, value: Range) => setDays(days.map((d, n) => (n === i ? value : d)));
  const wrong = mode !== 'off' && days.some((d) => d && (!d.from || !d.to || d.from === d.to));
  return (
    <Section title="Access hours" ownFoot>
      <Form disabled={!canEdit} onFinish={() => save(mode === 'off' ? null : { mode, days, exemptRoles, exemptUsers })}>
        <SetRow wide label="Outside these hours"><Radio.Group optionType="button" buttonStyle="solid" value={mode} onChange={(e) => setMode(e.target.value)} options={[{ value: 'off', label: 'No limit' }, { value: 'reason', label: 'Ask for a reason' }, { value: 'block', label: 'No access' }]} /></SetRow>
        {mode !== 'off' && <>
          {ORDER.map((i) => <Day key={i} name={DAYS[i]!} range={days[i] ?? null} set={(v) => set(i, v)} />)}
          <p className="sec-note">Times are in {zoneName(meta.agency.timezone)}. If the end is earlier than the start, the hours run past midnight.</p>
          {wrong && <Typography.Paragraph type="danger">Enter a start and an end for each day.</Typography.Paragraph>}
          <SetRow wide label="Roles with no limit" help="Administrators never have a limit."><Select aria-label="Roles with no limit" mode="multiple" className="ss-full" value={exemptRoles} onChange={setRoles} placeholder="None" showSearch={{ optionFilterProp: 'label' }} options={roles.filter((r) => !r.admin).map((r) => ({ value: r.id, label: r.name }))} /></SetRow>
          <SetRow wide label="Users with no limit"><UserInput multiple value={exemptUsers} onChange={(v) => setUsers((v as string[] | null) ?? [])} /></SetRow>
        </>}
        {canEdit && <Foot cancel={cancel} saving={saving} wrong={wrong} />}
      </Form>
    </Section>
  );
}

/** One day of the access hours: words while the group is read. */
function Day({ name, range, set }: { name: string; range: Range; set: (value: Range) => void }) {
  const reading = useReading();
  if (reading) return <SetRow label={name}><Shown>{range ? `${clockWords(range.from)} to ${clockWords(range.to)}` : 'No access'}</Shown></SetRow>;
  return (
    <SetRow label={<Checkbox checked={Boolean(range)} onChange={(e) => set(e.target.checked ? { from: '07:00', to: '19:00' } : null)}>{name}</Checkbox>}>
      {range ? <span className="sec-hours-times"><TimeInput value={range.from} onChange={(v) => set({ ...range, from: v ?? '' })} /><span>to</span><TimeInput value={range.to} onChange={(v) => set({ ...range, to: v ?? '' })} /></span> : <Typography.Text type="secondary">No access</Typography.Text>}
    </SetRow>
  );
}
