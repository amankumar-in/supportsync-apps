import { Alert, App, Button, Checkbox, ConfigProvider, Drawer, Form, Input, Radio, Select, Space, Typography, Upload } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { useState } from 'react';
import { browserSupportsWebAuthn, startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { askPassword } from '../askPassword';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { capi, cdownload, errorText, useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import type { Tenant } from './AgenciesPage';
import { DayInput } from '../DayInput';
import { useTeam } from './TeamPage';
import { searchBox } from '../../ui/Choose';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

interface Op { user_id: string; name: string; email: string; role: 'admin' | 'operator'; title: string | null; keys: string[]; scope_agency_id: string | null; scope_agency: string | null; ends_on: string | null; /** Has not opened the invitation yet. */ invited: boolean; two_factor: boolean; passkeys: number; trained_on: string | null; confidentiality_on: string | null; contractor: boolean; subcontractor_on: string | null; papers_self: boolean; files: Array<{ id: string; kind: PaperKind; name: string; added_by_name: string; added_at: string }> }
interface Invitation { url: string; code: string | null }
type PaperKind = 'training' | 'confidentiality' | 'subcontractor';

export function OperatorsPage() {
  const query = useConsole<{ keys: Record<string, string>; mayGive: string[]; ownPapers: boolean; operators: Op[] }>(['operators'], '/api/console/operators');
  const [params, setParams] = useSearchParams(); const [adding, setAdding] = useState(false); const team = useTeam(!useOperator().data?.scopeAgencyId).data;
  const setOpen = (o: Op | 'new' | null) => { setAdding(o === 'new'); setParams(o && o !== 'new' ? { id: o.user_id } : {}, { replace: true }); };
  const { modal, message } = App.useApp();
  // Once an Operator has a passkey, the console opens only to a sign-in made with it.
  const addPasskey = async () => {
    if (!(await askPassword(modal))) return;
    try {
      const optionsJSON = await capi<PublicKeyCredentialCreationOptionsJSON>('/api/auth/passkey/generate-register-options');
      await capi('/api/auth/passkey/verify-registration', { json: { response: await startRegistration({ optionsJSON }), name: 'Console' } });
      void message.success('Passkey added. From now on, sign in to the console with it.'); await query.refetch();
    } catch (e) { if ((e as Error).name !== 'NotAllowedError' && (e as Error).name !== 'AbortError') void message.error(errorText(e)); }
  };
  return (
    <Page>
      <PageHead title="Operators" actions={<Space wrap>{browserSupportsWebAuthn() && <Button onClick={() => void addPasskey()}>Add my passkey</Button>}<Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>Add Operator</Button></Space>} />
      <QueryState query={query}>
        {({ operators, keys, mayGive, ownPapers }) => { const open = adding ? 'new' : operators.find((o) => o.user_id === params.get('id')); return (
          <>
            <DataTable<Op> cards={['Role', 'Access', 'Two-step verification', 'Agencies', 'End date']} rowKey="user_id" pagination={false} dataSource={operators} opens={{ run: setOpen }} scroll={{ x: 'max-content' }} columns={[
              { title: 'Name', render: (_, o) => <><strong>{o.name}</strong><br /><Typography.Text type="secondary">{o.email}</Typography.Text>{o.invited && <div><Tag tone="warn">Invited</Tag></div>}</> }, { title: 'Title', dataIndex: 'title' },
              ...(team ? [{ title: 'Role', render: (_: unknown, o: Op) => { const p = team.operators.find((x) => x.user_id === o.user_id); return p?.role ? <>{p.role}{p.differs && <div><Tag tone="warn">Different permissions</Tag></div>}</> : ''; } }] : []),
              { title: 'Access', render: (_, o) => (o.role === 'admin' ? <Tag tone="info">Administrator</Tag> : `${o.keys.length} of ${Object.keys(keys).length} permissions`) },
              { title: 'Agencies', render: (_, o) => o.scope_agency ?? 'All' }, { title: 'Two-step verification', render: (_, o) => <Tag tone={o.passkeys || o.two_factor ? 'good' : 'warn'}>{o.passkeys ? 'Passkey' : o.two_factor ? 'On' : 'Off'}</Tag> }, { title: 'Training and agreements', render: (_, o) => (o.trained_on && o.confidentiality_on && (!o.contractor || o.subcontractor_on) ? <>Trained {formatDate(o.trained_on)}{o.papers_self && ', recorded by themselves'}</> : <Tag tone="warn">Incomplete</Tag>) }, { title: 'End date', render: (_, o) => formatDate(o.ends_on) },
            ]} />
            {open && <OperatorDrawer key={open === 'new' ? 'new' : open.user_id} value={open === 'new' ? null : open} keys={keys} mayGive={mayGive} ownPapers={ownPapers} onClose={() => setOpen(null)} />}
          </>
        ); }}
      </QueryState>
    </Page>
  );
}

function OperatorDrawer({ value, keys, mayGive, ownPapers, onClose }: { value: Op | null; keys: Record<string, string>; /** The permissions the person here holds: nobody gives out more. */ mayGive: string[]; /** Nobody else can record this person's training and agreements. */ ownPapers: boolean; onClose: () => void }) {
  const [form] = Form.useForm();
  const { modal, message } = App.useApp();
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const me = useOperator().data;
  const agencies = useConsole<{ agencies: Tenant[] }>(['agencies'], '/api/console/agencies').data?.agencies ?? [];
  const { save, busy, problem, clear } = useSave();
  const team = useTeam(!me?.scopeAgencyId).data; const given = team?.operators.find((x) => x.user_id === value?.user_id)?.role_key ?? null;
  // A role only fills in the permissions, which can still be changed one by one.
  const canGive = (k: string) => mayGive.includes(k) || Boolean(value?.keys.includes(k)); const limited = Object.keys(keys).some((k) => !canGive(k));
  const fill = (key: string | undefined) => { const r = team?.roles.find((x) => x.key === key); if (r) form.setFieldsValue({ role: r.admin ? 'admin' : 'operator', keys: r.admin ? form.getFieldValue('keys') : r.keys.filter(canGive) }); };
  const role = Form.useWatch('role', form) as string | undefined;
  const self = value?.user_id === me?.user.id;
  const papersClosed = self && !ownPapers;
  const contractor = Form.useWatch('contractor', form) as boolean | undefined; const PAPERS = ['trained_on', 'confidentiality_on', 'contractor', 'subcontractor_on'] as const;
  /** After the permissions, because the name of a role alone changes nothing. A new Operator is known by email until the list is read again. */
  const giveRole = async (key: string | null, body: Record<string, unknown>) => {
    const put = (user: string, done: string) => save(`/api/console/team/operators/${encodeURIComponent(user)}/role`, 'PUT', { role: key }, done); if (value) return Boolean(await put(value.user_id, ''));
    // The new Operator exists already, so the form closes either way and says when only the role is missing.
    const made = await capi<{ operators: Op[] }>('/api/console/operators').then((d) => d.operators.find((x) => x.email.toLowerCase() === String(body.email).trim().toLowerCase()), () => undefined);
    if (!made || !(await put(made.user_id, 'Operator saved'))) void message.error('Operator saved, but not the role. Open the Operator to choose it.'); return true;
  };
  const submit = async (v: Record<string, unknown>) => {
    const papers = { trained_on: v.trained_on || null, confidentiality_on: v.confidentiality_on || null, contractor: Boolean(v.contractor), subcontractor_on: v.contractor ? v.subcontractor_on || null : null };
    const rest = Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'role_key' && !(PAPERS as readonly string[]).includes(k))); const next = v.role_key === undefined && !team ? given : (v.role_key as string | undefined) ?? null;
    const body = { ...rest, keys: v.keys ?? value?.keys ?? [], ends_on: v.ends_on || null, scope_agency_id: v.scope_agency_id ?? null };
    // One's own access is another Operator's to change; one's own papers only when there is no other.
    const access = self ? {} : await save<{ invitation?: Invitation | null }>(value ? `/api/console/operators/${value.user_id}` : '/api/console/operators', value ? 'PATCH' : 'POST', body, value || next ? '' : 'Operator saved');
    if (access && !self && next !== given && !(await giveRole(next, body))) return;
    if (access?.invitation) { setInvitation(access.invitation); return; }
    if (access && (!value || await save(`/api/console/operators/${value.user_id}/papers`, 'PUT', papers, 'Operator saved'))) onClose();
  };
  const again = async () => { const made = await save<Invitation>(`/api/console/operators/${value!.user_id}/invitation`, 'POST', {}, ''); if (made) setInvitation(made); };
  const removePasskeys = async () => { if (!(await askPassword(modal))) return; try { await capi(`/api/console/operators/${value!.user_id}/passkeys/remove`, { method: 'POST' }); void message.success('Passkeys removed'); onClose(); } catch (e) { void message.error(errorText(e)); } };
  const remove = () => modal.confirm({ title: `Remove ${value!.name} from the console?`, okText: 'Remove', okButtonProps: { danger: true }, onOk: async () => { try { await capi(`/api/console/operators/${value!.user_id}`, { method: 'DELETE' }); onClose(); location.reload(); } catch (e) { void message.error(errorText(e)); } } });
  const canSave = !self || ownPapers;
  return (
    <Drawer open size={560} title={value?.name ?? 'Add Operator'} onClose={onClose}
      extra={value && !self && !invitation && <Space>{value.invited && <Button onClick={() => void again()}>New invitation link</Button>}{value.passkeys > 0 && <Button onClick={() => void removePasskeys()}>Remove passkeys</Button>}<Button danger onClick={remove}>Remove</Button></Space>}
      className="ss-form-drawer" footer={invitation ? <div className="ss-drawer-footer"><Button type="primary" onClick={onClose}>Done</Button></div> : <div className="ss-drawer-footer"><Button onClick={onClose}>{canSave ? 'Cancel' : 'Close'}</Button>{canSave && <Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button>}</div>}>
      <Problem error={problem} />
      {invitation && <Alert type="info" showIcon title="Invitation link" description={<><Typography.Paragraph copyable>{invitation.url}</Typography.Paragraph>{invitation.code && <p>Code: <strong className="ss-num">{invitation.code}</strong>. Give it by phone, apart from the link.</p>}</>} />}
      {self && <p>{ownPapers ? 'No other Operator can manage Operators, so you record your own training and agreements, with the papers attached. Another administrator changes your access.' : 'Another Operator changes your access and records your training and agreements.'}</p>}
      {!invitation && <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} initialValues={{ role: value?.role ?? 'operator', title: value?.title ?? '', keys: value?.keys ?? [], scope_agency_id: value?.scope_agency_id ?? undefined, ends_on: value?.ends_on ?? '', trained_on: value?.trained_on ?? '', confidentiality_on: value?.confidentiality_on ?? '', contractor: value?.contractor ?? false, subcontractor_on: value?.subcontractor_on ?? '' }}>
        <ConfigProvider componentDisabled={self}>
          {!value && <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Enter a valid email address.' }]}><Input maxLength={200} /></Form.Item>}
          {!value && <Form.Item name="name" label="Name" extra="Needed for somebody who has no account yet. They get an invitation link."><Input maxLength={120} /></Form.Item>}
          <Form.Item name="title" label="Title"><Input maxLength={120} /></Form.Item>
          {team && <Form.Item name="role_key" label="Role" initialValue={given ?? undefined}><Select allowClear placeholder="No role" showSearch={searchBox(team.roles.length)} onChange={fill} options={team.roles.map((r) => ({ value: r.key, label: r.name, disabled: r.admin && me?.role !== 'admin' }))} /></Form.Item>}
          <Form.Item name="role" label="Access" required><Radio.Group options={[{ value: 'operator', label: 'Selected permissions' }, { value: 'admin', label: 'Administrator', disabled: me?.role !== 'admin' }]} /></Form.Item>
          {role !== 'admin' && <Form.Item name="keys" label="Permissions" required extra={limited ? 'You can give only the permissions you have yourself.' : undefined}><Checkbox.Group className="pc-modules" options={Object.entries(keys).map(([v, label]) => ({ value: v, label, disabled: self || !canGive(v) }))} /></Form.Item>}
          <Form.Item name="scope_agency_id" label="Limit to one agency"><Select allowClear options={agencies.map((a) => ({ value: a.id, label: a.name }))} showSearch={{ optionFilterProp: 'label' }} placeholder="All agencies" /></Form.Item>
          <Form.Item name="ends_on" label="End date"><DayInput /></Form.Item>
        </ConfigProvider>
        {value && <ConfigProvider componentDisabled={papersClosed}>
          <Form.Item name="trained_on" label="Privacy and security training completed" extra="Needed before you can create a real agency, as is the confidentiality agreement."><DayInput /></Form.Item>
          <PaperFiles onAttached={clear} operator={value} kind="training" label="Training certificate" closed={papersClosed} />
          <Form.Item name="confidentiality_on" label="Confidentiality agreement signed"><DayInput /></Form.Item>
          <PaperFiles onAttached={clear} operator={value} kind="confidentiality" label="Signed confidentiality agreement" closed={papersClosed} />
          <Form.Item name="contractor" valuePropName="checked"><Checkbox>Contractor</Checkbox></Form.Item>
          {contractor && <><Form.Item name="subcontractor_on" label="Subcontractor agreement signed"><DayInput /></Form.Item><PaperFiles onAttached={clear} operator={value} kind="subcontractor" label="Signed subcontractor agreement" closed={papersClosed} /></>}
        </ConfigProvider>}
      </Form>}
    </Drawer>
  );
}

/** The files that show one paper of an Operator: the newest first. */
function PaperFiles({ operator, kind, label, closed, onAttached }: { operator: Op; kind: PaperKind; label: string; closed: boolean; onAttached: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const base = `/api/console/operators/${operator.user_id}/papers`;
  const attach = async (file: File) => {
    setBusy(true);
    try { const body = new FormData(); body.set('file', file); await capi(`${base}/${kind}`, { method: 'POST', body }); await client.invalidateQueries({ queryKey: ['console', 'operators'] }); onAttached(); void message.success('File attached'); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Form.Item label={label}>
      {operator.files.filter((f) => f.kind === kind).map((f) => <div key={f.id}><Button type="link" disabled={false} onClick={() => void cdownload(`${base}/${f.id}`, undefined, f.name).catch((e) => message.error(errorText(e)))}>{f.name}</Button><Typography.Text type="secondary">{f.added_by_name}, {formatDate(f.added_at)}</Typography.Text></div>)}
      {!closed && <Upload accept="application/pdf,image/png,image/jpeg" showUploadList={false} beforeUpload={(file) => { void attach(file); return false; }}><Button loading={busy} icon={<Icon name="upload" />}>Attach file</Button></Upload>}
    </Form.Item>
  );
}
