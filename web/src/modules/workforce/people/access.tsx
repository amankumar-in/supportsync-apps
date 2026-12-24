// The Access tab of a staff record. Follows the BambooHR "Access level" setting on an employee record and the user
// page in Google Admin: sign-in email, role, team, the open invitation, password reset, and whether the person may
// sign in. Shown only to people allowed to manage users.
import { LeavingDialog } from '../../package/LeavingDialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Descriptions, Input, Select, Skeleton, Space, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useWorkforce, useWorkforceRefresh } from './shared';
import { Notice, Status } from '../../../ui/Page';
import { toneOf } from '../../../ui/tone';

interface Access {
  membership_id: string; user_id: string; name: string; email: string; status: 'invited' | 'active' | 'deactivated'; role_id: string; role_name: string; team_id: string | null; two_factor: boolean; added_at: string;
  last_active: string | null; joined_at: string | null; never_joined: boolean; self: boolean; can_change_role: boolean;
  invitation: { id: string; token: string; expires_at: string; created_at: string; invited_by: string | null; expired: boolean } | null;
}

export const useRoles = () => useQuery({ queryKey: ['setup-roles'], queryFn: () => api<{ roles: Array<{ id: string; name: string }> }>('/api/setup/roles') });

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

const STATUS = { invited: { label: 'Invited', color: 'blue' }, active: { label: 'Active', color: 'green' }, deactivated: { label: 'Inactive', color: undefined } } as const;

export function AccessTab({ userId }: { userId: string }) {
  const { meta } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useAccessRefresh();
  const roles = useRoles();
  const access = useWorkforce<Access>(`staff/${userId}/access`);
  const [busy, setBusy] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  if (access.error) return <Notice of={[{ tone: 'bad', title: 'Could not load access', why: (access.error as Error).message }]} />;
  if (!access.data) return <Skeleton active />;
  const a = access.data;
  const run = async (key: string, work: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try { await work(); void message.success(done); await refresh(); return true; } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Something went wrong.'); return false; } finally { setBusy(null); }
  };
  const save = (key: string, json: Record<string, unknown>, done: string) => run(key, () => api(`/api/setup/users/${a.membership_id}`, { method: 'PATCH', json }), done);
  const activate = () => modal.confirm({ title: `Activate ${a.name}?`, content: `They can sign in again as ${a.role_name}.`, okText: 'Activate', onOk: () => save('status', { status: 'active' }, 'Access activated') });
  const reset = () => modal.confirm({ title: 'Send password reset link?', content: `${a.email} gets a one-time link that expires in 30 minutes. ${a.name} is signed out everywhere.`, okText: 'Send link', onOk: () => sendReset() });
  // Where email is held, nothing goes out: the link is shown here to hand over.
  const sendReset = async () => {
    setBusy('reset');
    try {
      const r = await api<{ link?: string }>(`/api/setup/users/${a.membership_id}/reset-password`, { json: { signOutEverywhere: true } });
      if (r.link) modal.info({ title: 'No email was sent', content: <><p>Give {a.name} this link. It works once, for 30 minutes.</p><Input readOnly value={r.link} aria-label="Password link" onFocus={(e) => e.target.select()} /><Button className="ss-gap-top" onClick={() => void navigator.clipboard.writeText(r.link!).then(() => message.success('Link copied'), () => message.error('Could not copy. Select the link and copy it.'))}>Copy link</Button></>, okText: 'Done' });
      else void message.success('Password reset link sent');
      await refresh();
    } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Something went wrong.'); } finally { setBusy(null); }
  };
  const cancel = () => modal.confirm({ title: 'Cancel invitation?', content: 'The link stops working. The staff record stays.', okText: 'Cancel invitation', cancelText: 'Keep', okButtonProps: { danger: true }, onOk: () => run('invite', () => api(`/api/workforce/staff/${userId}/invitation`, { method: 'DELETE' }), 'Invitation canceled') });
  const renew = () => run('invite', () => api(`/api/workforce/staff/${userId}/invitation`, { json: {} }), 'New invitation link created');

  return (
    <div className="wf-stack">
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
          <Select aria-label="Role" className="wf-access-field" value={a.role_id} loading={busy === 'role' || roles.isLoading} showSearch={{ optionFilterProp: 'label' }} options={(roles.data?.roles ?? []).map((r) => ({ value: r.id, label: r.name }))}
            onChange={(roleId: string) => modal.confirm({ title: `Change role to ${roles.data?.roles.find((r) => r.id === roleId)?.name}?`, content: `What ${a.name} can view and change follows the new role from their next page.`, okText: 'Change role', onOk: () => save('role', { roleId }, 'Role changed') })} />
        ) : <>{a.role_name} <Typography.Text type="secondary">Requires permission to manage roles</Typography.Text></> },
        { key: 'team', label: 'Team', children: <Select aria-label="Team" className="wf-access-field" allowClear value={a.team_id ?? undefined} loading={busy === 'team'} notFoundContent="No teams" options={meta.teams.map((t) => ({ value: t.id, label: t.name }))} onChange={(teamId?: string) => void save('team', { teamId: teamId ?? null }, 'Team saved')} /> },
        ...(a.status === 'active' ? [
          { key: 'password', label: 'Password', children: <Button size="small" loading={busy === 'reset'} onClick={reset}>Send password reset link</Button> },
          { key: 'two', label: 'Two-step verification', children: a.two_factor ? <Status tone="good">On</Status> : <Status tone="none">Off</Status> },
        ] : []),
        { key: 'last', label: 'Last active', children: a.last_active ? formatDateTime(a.last_active) : 'Never' },
        { key: 'added', label: 'Added', children: `${formatDate(a.added_at)}${a.joined_at ? ` · Joined ${formatDate(a.joined_at)}` : ''}` },
      ]} />
      {a.never_joined && a.status !== 'active' && (
        <section aria-label="Invitation">
          <Typography.Title level={5}>Invitation</Typography.Title>
          {a.invitation && !a.invitation.expired ? (
            <div className="wf-stack">
              <InvitationLink token={a.invitation.token} />
              <Typography.Text type="secondary">Created {formatDateTime(a.invitation.created_at)}{a.invitation.invited_by ? ` by ${a.invitation.invited_by}` : ''} · Expires {formatDate(a.invitation.expires_at)}</Typography.Text>
              <Space wrap><Button loading={busy === 'invite'} onClick={() => void renew()}>Create new link</Button><Button danger onClick={cancel}>Cancel invitation</Button></Space>
            </div>
          ) : (
            <Space wrap><Status tone="warn">{a.invitation ? `Expired ${formatDate(a.invitation.expires_at)}` : 'No open invitation'}</Status><Button type="primary" loading={busy === 'invite'} onClick={() => void renew()}>Create invitation</Button></Space>
          )}
        </section>
      )}
    </div>
  );
}
