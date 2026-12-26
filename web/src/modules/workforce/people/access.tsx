// The Access tab of a staff record. Follows the BambooHR "Access level" setting on an employee record and the user
// page in Google Admin: sign-in email, role, team, the open invitation, password reset, and whether the person may
// sign in. Shown only to people allowed to manage users.
import { LeavingDialog } from '../../package/LeavingDialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Descriptions, Form, Input, Modal, Radio, Select, Skeleton, Space, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { act } from '../../cards/data';
import { DevicesCard } from '../../setup/DevicesCard';
import { DateInput, LookupInput } from '../../../platform/FieldInput';
import { ListInput } from '../../../platform/ListInput';
import { Ask } from '../../programs/Ask';
import { AccessHistory } from './AccessHistory';
import { CopyAccess } from './CopyAccess';
import { RightsPanel } from './RightsPanel';
import { useWorkforce, useWorkforceRefresh } from './shared';
import { Notice, Status } from '../../../ui/Page';
import { toneOf } from '../../../ui/tone';

interface Access {
  membership_id: string; user_id: string; name: string; email: string; status: 'invited' | 'active' | 'deactivated'; role_id: string; role_name: string; team_id: string | null; two_factor: boolean; passkeys: number; added_at: string;
  site_id: string | null; site: string | null; program_ids: string[]; programs: string[]; can_change_places: boolean;
  limit_program_ids: string[]; limit_counties: string[]; limit_site_ids: string[]; limit_programs: string[]; limit_sites: string[];
  last_active: string | null; joined_at: string | null; never_joined: boolean; self: boolean; can_change_role: boolean;
  invitation: { id: string; token: string; expires_at: string; created_at: string; invited_by: string | null; expired: boolean } | null;
}

/** Which leads and referrals the limit leaves, in words. */
const limitWords = (a: { limit_programs: string[]; limit_counties: string[]; limit_sites: string[] }, county: (value: string) => string) =>
  [a.limit_programs.join(', '), a.limit_counties.map(county).join(', '), a.limit_sites.join(', ')].filter(Boolean).join(' · ') || 'All the role allows';

export const useRoles = () => useQuery({ queryKey: ['setup-roles'], queryFn: () => api<{ roles: Array<{ id: string; name: string; key?: string; based_on?: string | null; /** False: a role the agency has not turned on. */ in_use?: boolean }> }>('/api/setup/roles') });

/** After a change to who has access: staff lists, and the names, roles and teams every picker uses. */
export function useAccessRefresh() {
  const { refresh } = useMeta();
  const client = useQueryClient();
  const workforce = useWorkforceRefresh();
  return async () => { workforce(); void client.invalidateQueries({ queryKey: ['record', 'staff_profile'] }); await refresh(); };
}

export function InvitationLink({ token }: { token: string }) {
  const { message } = App.useApp();
  const link = `${location.origin}/invite/${token}`;
  const copy = async () => { try { await navigator.clipboard.writeText(link); void message.success('Invitation link copied'); } catch { void message.error('Could not copy. Select the link and copy it.'); } };
  return <Space.Compact block><Input readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.target.select()} /><Button type="primary" onClick={() => void copy()}>Copy link</Button></Space.Compact>;
}

/** Shown once: the code never stands in an email, and no page shows it again. */
export function CodeOnce({ code, label }: { code: string; label: string }) {
  return <Notice of={[{ tone: 'info', title: <>{label}: <strong className="ss-num">{code}</strong></>, why: 'Give it in person or by phone. It works once, for 72 hours, and is not shown again.' }]} />;
}

const STATUS = { invited: { label: 'Invited', color: 'blue' }, active: { label: 'Active', color: 'green' }, deactivated: { label: 'Inactive', color: undefined } } as const;

interface Held { role: string; access_ends_on: string | null; one_only: boolean; limits: { programs: Array<{ id: string; name: string }>; sites: Array<{ id: string; name: string }> }; more: Array<{ id: string; role_id: string; name: string; starts_on: string | null; ends_on: string | null }> }
interface RoleCheck { blocked: string | null; both_sides: string[]; adds: number; removes: number }
const checkRole = (user_id: string, role_id: string, as_main: boolean) => act<RoleCheck>('check_role_for_staff', { user_id, role_id, as_main });
/** Steps that need two people, when one person would hold both sides. */
const bothSides = (name: string, c: RoleCheck | undefined) => Boolean(c?.both_sides.length) && { tone: 'info' as const, title: `${name} could do both sides of a step that needs two people`, why: `${c!.both_sides.join('. ')}. A second person still has to approve what ${name} asks for.` };
const datesOf = (r: { starts_on: string | null; ends_on: string | null }) => [r.starts_on && `from ${formatDate(r.starts_on)}`, r.ends_on && `through ${formatDate(r.ends_on)}`].filter(Boolean).join(' ');

export function AccessTab({ userId }: { userId: string }) {
  const { meta } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useAccessRefresh();
  const roles = useRoles();
  const access = useWorkforce<Access>(`staff/${userId}/access`);
  const [busy, setBusy] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false); const [code, setCode] = useState<{ code: string; label: string; link?: string } | null>(null); const [resetting, setResetting] = useState(false); const [form] = Form.useForm<{ identityCheck: string }>();
  const held = useQuery({ queryKey: ['workforce', 'roles-of', userId], queryFn: () => act<Held>('list_roles_of_staff', { user_id: userId }) }); const [adding, setAdding] = useState(false); const [devices, setDevices] = useState(false); const [role] = Form.useForm<{ role_id: string; starts_on?: string; ends_on?: string }>(); const [panel, setPanel] = useState<'rights' | 'copy' | 'places' | 'limits' | 'history' | null>(null);
  const chosen = Form.useWatch('role_id', role); const checked = useQuery({ queryKey: ['workforce', 'role-check', userId, chosen], enabled: adding && Boolean(chosen), queryFn: () => checkRole(userId, chosen!, false) }).data;
  if (access.error) return <Notice of={[{ tone: 'bad', title: 'Could not load access', why: (access.error as Error).message }]} />;
  if (!access.data) return <Skeleton active />;
  const a = access.data;
  const run = async (key: string, work: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try { await work(); void message.success(done); await refresh(); return true; } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Something went wrong.'); return false; } finally { setBusy(null); }
  };
  const changeRole = async (roleId: string) => {
    const name = roles.data?.roles.find((r) => r.id === roleId)?.name; let c: RoleCheck; try { c = await checkRole(userId, roleId, true); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Something went wrong.'); return; }
    modal.confirm({ title: `Change role to ${name}?`, content: <><p>What {a.name} can view and change follows the new role the next time they open a page.</p><Notice of={[bothSides(a.name, c)]} /></>, okText: 'Change role', onOk: () => save('role', { roleId }, 'Role changed') });
  };
  const save = (key: string, json: Record<string, unknown>, done: string) => run(key, () => api(`/api/setup/users/${a.membership_id}`, { method: 'PATCH', json }), done);
  const activate = () => modal.confirm({ title: `Activate ${a.name}?`, content: `They can sign in again as ${a.role_name}.`, okText: 'Activate', onOk: () => save('status', { status: 'active' }, 'Access activated') });
  const reset = async ({ identityCheck }: { identityCheck: string }) => { if (await run('reset', async () => setCode({ ...(await api<{ code: string; link?: string }>(`/api/setup/users/${a.membership_id}/reset-password`, { json: { signOutEverywhere: true, identityCheck } })), label: 'Recovery code' }), 'Password reset')) setResetting(false); };
  const cancel = () => modal.confirm({ title: 'Cancel invitation?', content: 'The link stops working. The staff record stays.', okText: 'Cancel invitation', cancelText: 'Keep', okButtonProps: { danger: true }, onOk: () => run('invite', () => api(`/api/workforce/staff/${userId}/invitation`, { method: 'DELETE' }), 'Invitation canceled') });
  const renew = () => run('invite', async () => setCode({ ...(await api<{ code: string }>(`/api/workforce/staff/${userId}/invitation`, { json: {} })), label: 'Enrollment code' }), meta.emailArrives ? 'New invitation sent' : 'New invitation created. No email is sent from here.');
  const recode = () => run('code', async () => setCode({ ...(await api<{ code: string }>(`/api/workforce/staff/${userId}/enrollment-code`, { json: {} })), label: 'Enrollment code' }), 'New code created');

  return (
    <div className="wf-stack l-flex l-col l-g16">
      {code && <CodeOnce code={code.code} label={code.label} />}
      {code?.link && <Alert type="info" showIcon title="No email was sent" description={<>Give {a.name} this link and the code. The link works once, for 30 minutes.<Typography.Paragraph copyable className="ss-gap-top">{code.link}</Typography.Paragraph></>} />}
      <Modal open={resetting} title={`Reset the password of ${a.name}?`} okText="Send link and create code" confirmLoading={busy === 'reset'} onCancel={() => setResetting(false)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void reset(v)}>
          <Form.Item name="identityCheck" label="How did you check who this person is?" extra={`${a.name} is signed out everywhere and ${meta.emailArrives ? `gets a link at ${a.email}` : 'you get a link to hand over'}. The link works for 30 minutes and needs the code that you see next.`} rules={[{ required: true, message: 'Identity check is required.' }]}>
            <Radio.Group options={[{ value: 'in_person', label: 'In person' }, { value: 'video_with_colleague', label: 'Video call with a colleague who knows them' }]} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal open={devices} title={`Devices of ${a.name}`} footer={null} onCancel={() => setDevices(false)} destroyOnHidden width={620}><DevicesCard of={{ id: userId, name: a.name }} /></Modal>
      <Modal open={adding} title={`Add a role for ${a.name}`} okText="Add role" confirmLoading={busy === 'more'} onCancel={() => setAdding(false)} onOk={() => role.submit()} destroyOnHidden>
        <Form form={role} layout="vertical" onFinish={(v) => void run('more', () => act('add_staff_role', { user_id: userId, role_id: v.role_id, starts_on: v.starts_on ?? null, ends_on: v.ends_on ?? null }), 'Role added').then((ok) => { if (ok) { setAdding(false); void held.refetch(); } })}>
          <Form.Item name="role_id" label="Role" extra={`${a.name} can then do what either role allows.`} rules={[{ required: true, message: 'Role is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={(roles.data?.roles ?? []).filter((r) => r.id !== a.role_id && !held.data?.more.some((m) => m.role_id === r.id)).map((r) => ({ value: r.id, label: r.name }))} /></Form.Item>
          <Notice of={[Boolean(checked?.blocked) && { tone: 'bad', title: checked!.blocked! }, bothSides(a.name, checked)]} />
          <Form.Item name="starts_on" label="Start date"><DateInput /></Form.Item>
          <Form.Item name="ends_on" label="End date" extra="The role ends by itself after this day."><DateInput /></Form.Item>
        </Form>
      </Modal>
      {panel === 'rights' && <RightsPanel userId={userId} name={a.name} onClose={() => setPanel(null)} />}
      {panel === 'history' && <AccessHistory userId={userId} name={a.name} onClose={() => setPanel(null)} />}
      {panel === 'copy' && <CopyAccess userId={userId} name={a.name} onClose={() => { setPanel(null); void refresh(); }} />}
      {panel === 'places' && <Ask title="Site and programs" ok="Save" done="Site and programs saved" onClose={() => setPanel(null)} initial={{ site_id: a.site_id, program_ids: a.program_ids, ...(a.self ? {} : { limit_program_ids: a.limit_program_ids, limit_counties: a.limit_counties, limit_site_ids: a.limit_site_ids }) }} run={(v) => act('set_staff_places', { user_id: userId, site_id: v.site_id ?? null, program_ids: v.program_ids ?? [], ...(a.self ? {} : { limit_program_ids: v.limit_program_ids ?? [], limit_counties: v.limit_counties ?? [], limit_site_ids: v.limit_site_ids ?? [] }) })}>
        <Form.Item name="site_id" label="Site"><LookupInput object="site" initialLabel={a.site ?? undefined} /></Form.Item>
        <Form.Item name="program_ids" label="Programs"><ListInput listOf="program" placeholder="None" /></Form.Item>
        {!a.self && <>
          <Typography.Title level={5}>Leads and referrals this person sees</Typography.Title>
          <Form.Item name="limit_program_ids" label="Only these programs"><ListInput listOf="program" placeholder="All programs" /></Form.Item>
          <Form.Item name="limit_counties" label="Only these counties"><Select mode="multiple" placeholder="All counties" optionFilterProp="label" options={(meta.picklists.find((l) => l.key === 'county_ca')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item name="limit_site_ids" label="Only programs at these sites" extra="With a limit, records without a program or county are hidden unless assigned to this person."><ListInput listOf="site" placeholder="All sites" /></Form.Item>
        </>}
      </Ask>}
      {panel === 'limits' && held.data && <Ask title="Limit to programs and sites" ok="Save" done="Limit saved" onClose={() => setPanel(null)} initial={{ program_ids: held.data.limits.programs.map((p) => p.id), site_ids: held.data.limits.sites.map((s) => s.id) }} run={(v) => act('set_access_limits', { user_id: userId, program_ids: v.program_ids ?? [], site_ids: v.site_ids ?? [] })}>
        <Form.Item name="program_ids" label="Programs"><ListInput listOf="program" placeholder="All programs" /></Form.Item>
        <Form.Item name="site_ids" label="Sites" extra={`${a.name} also keeps their own caseload. Members without a case or site here are not shown.`}><ListInput listOf="site" placeholder="All sites" /></Form.Item>
      </Ask>}
      <Descriptions bordered size="small" column={1} className="wf-access" items={[
        { key: 'status', label: 'Access', children: (
          <Space wrap>
            <Status tone={toneOf(STATUS[a.status].color)}>{STATUS[a.status].label}</Status>
            {a.status === 'active' && !a.self && <Button size="small" danger loading={busy === 'status'} onClick={() => setLeaving(true)}>Deactivate</Button>}{leaving && <LeavingDialog ids={[a.user_id]} how="access" membershipId={a.membership_id} onClose={() => setLeaving(false)} onDone={() => { setLeaving(false); void refresh(); }} />}
            {a.status === 'deactivated' && !a.never_joined && <Button size="small" loading={busy === 'status'} onClick={activate}>Activate</Button>}
          </Space>
        ) },
        { key: 'email', label: 'Sign-in email', children: email === null ? (
          <Space wrap>{a.email}{a.never_joined && a.status !== 'active' && <Button size="small" onClick={() => setEmail(a.email)}>Edit</Button>}</Space>
        ) : (
          <Space wrap>
            <Input value={email} aria-label="Sign-in email" inputMode="email" onChange={(e) => setEmail(e.target.value)} className="wf-access-field" />
            <Button size="small" type="primary" loading={busy === 'email'} disabled={!email.trim()} onClick={() => void save('email', { email: email.trim() }, 'Sign-in email saved').then((ok) => { if (ok) setEmail(null); })}>Save</Button>
            <Button size="small" onClick={() => setEmail(null)}>Cancel</Button>
          </Space>
        ) },
        { key: 'role', label: 'Role', children: a.can_change_role ? (
          <Select aria-label="Role" className="wf-access-field" value={a.role_id} loading={busy === 'role' || roles.isLoading} showSearch={{ optionFilterProp: 'label' }} options={(roles.data?.roles ?? []).filter((r) => r.in_use !== false || r.id === a.role_id).map((r) => ({ value: r.id, label: r.name }))}
            onChange={(roleId: string) => void changeRole(roleId)} />
        ) : <>{a.role_name} <Typography.Text type="secondary">Requires permission to manage roles</Typography.Text></> },
        ...(held.data ? [{ key: 'more', label: 'Additional roles', children: (
          <div className="wf-stack l-flex l-col l-g16">
            {held.data.more.map((r) => <Space key={r.id} wrap><span>{r.name}{datesOf(r) && <Typography.Text type="secondary"> {datesOf(r)}</Typography.Text>}</span>{a.can_change_role && <Button size="small" onClick={() => modal.confirm({ title: `Remove the role ${r.name}?`, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run('more', () => act('remove_staff_role', { user_id: userId, role_id: r.role_id }), 'Role removed').then(() => held.refetch()) })}>Remove</Button>}</Space>)}
            {held.data.one_only ? <Typography.Text type="secondary">A trainee or an auditor holds one role only.</Typography.Text> : a.can_change_role ? <div><Button size="small" onClick={() => setAdding(true)}>Add role</Button></div> : !held.data.more.length && 'None'}
          </div>
        ) }, { key: 'ends', label: 'Access ends', children: a.self ? formatDate(held.data.access_ends_on) || 'No end date' : <DateInput aria-label="Access ends" className="wf-access-field" value={held.data.access_ends_on ?? undefined} onChange={(v) => void run('ends', () => act('set_access_end', { user_id: userId, ends_on: v || null }), 'Saved').then(() => held.refetch())} /> }] : []),
        ...(a.can_change_role && !a.self ? [{ key: 'devices', label: 'Devices', children: <Button size="small" onClick={() => setDevices(true)}>Show devices</Button> }] : []),
        { key: 'rights', label: 'Rights', children: <Space wrap><Button size="small" onClick={() => setPanel('rights')}>What this person can do</Button><Button size="small" onClick={() => setPanel('history')}>History</Button>{!a.self && a.status !== 'deactivated' && <Button size="small" onClick={() => setPanel('copy')}>Copy access from a colleague</Button>}</Space> },
        ...(held.data ? [{ key: 'limits', label: 'Limited to', children: <Space wrap><span>{[...held.data.limits.programs, ...held.data.limits.sites].map((x) => x.name).join(', ') || 'No limit'}</span>{!a.self && a.status !== 'deactivated' && <Button size="small" onClick={() => setPanel('limits')}>Edit limit</Button>}</Space> }] : []),
        { key: 'places', label: 'Site and programs', children: <Space wrap><span>{[a.site, ...a.programs].filter(Boolean).join(', ') || 'None'}</span>{a.can_change_places && <Button size="small" onClick={() => setPanel('places')}>Edit</Button>}</Space> },
        { key: 'limits', label: 'Leads and referrals', children: limitWords(a, (v) => meta.picklists.find((l) => l.key === 'county_ca')?.options.find((o) => o.value === v)?.label ?? v) },
        { key: 'team', label: 'Team', children: <Select aria-label="Team" className="wf-access-field" allowClear value={a.team_id ?? undefined} loading={busy === 'team'} notFoundContent="No teams" options={meta.teams.map((t) => ({ value: t.id, label: t.name }))} onChange={(teamId?: string) => void save('team', { teamId: teamId ?? null }, 'Team saved')} /> },
        ...(a.status === 'active' ? [
          { key: 'password', label: 'Password', children: a.self ? 'Change it in your settings' : <Button size="small" loading={busy === 'reset'} onClick={() => setResetting(true)}>Reset password</Button> },
          { key: 'two', label: 'Signs in with', children: a.passkeys ? <Status tone="good">Passkey</Status> : a.two_factor ? <Status tone="good">Authenticator app</Status> : <Status tone="none">Password only</Status> },
        ] : []),
        { key: 'last', label: 'Last active', children: a.last_active ? formatDateTime(a.last_active) : 'Never' },
        { key: 'added', label: 'Added', children: `${formatDate(a.added_at)}${a.joined_at ? ` · Joined ${formatDate(a.joined_at)}` : ''}` },
      ]} />
      {a.never_joined && a.status !== 'active' && (
        <section aria-label="Invitation">
          <Typography.Title level={5}>Invitation</Typography.Title>
          {a.invitation && !a.invitation.expired ? (
            <div className="wf-stack l-flex l-col l-g16">
              <InvitationLink token={a.invitation.token} />
              <Typography.Text type="secondary">Created {formatDateTime(a.invitation.created_at)}{a.invitation.invited_by ? ` by ${a.invitation.invited_by}` : ''} · Expires {formatDate(a.invitation.expires_at)}</Typography.Text>
              <Space wrap><Button loading={busy === 'invite'} onClick={() => void renew()}>Create new link</Button><Button loading={busy === 'code'} onClick={() => void recode()}>Create new code</Button><Button danger onClick={cancel}>Cancel invitation</Button></Space>
            </div>
          ) : (
            <Space wrap><Status tone="warn">{a.invitation ? `Expired ${formatDate(a.invitation.expires_at)}` : 'No open invitation'}</Status><Button type="primary" loading={busy === 'invite'} onClick={() => void renew()}>Create invitation</Button></Space>
          )}
        </section>
      )}
    </div>
  );
}
