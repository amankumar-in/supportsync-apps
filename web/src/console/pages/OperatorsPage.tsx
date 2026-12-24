import { App, Button, Checkbox, Drawer, Form, Input, Radio, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { browserSupportsWebAuthn, startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { askPassword } from '../askPassword';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { capi, errorText, useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import type { Tenant } from './AgenciesPage';
import { DayInput } from '../DayInput';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

interface Op { user_id: string; name: string; email: string; role: 'admin' | 'operator'; title: string | null; keys: string[]; scope_agency_id: string | null; scope_agency: string | null; ends_on: string | null; two_factor: boolean; passkeys: number; trained_on: string | null; confidentiality_on: string | null; contractor: boolean; subcontractor_on: string | null }

export function OperatorsPage() {
  const query = useConsole<{ keys: Record<string, string>; operators: Op[] }>(['operators'], '/api/console/operators');
  const [open, setOpen] = useState<Op | 'new' | null>(null);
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
        {({ operators, keys }) => (
          <>
            <DataTable<Op> cards={['Access', 'Two-step verification', 'Agencies', 'End date']} rowKey="user_id" pagination={false} dataSource={operators} opens={{ run: setOpen }} scroll={{ x: 'max-content' }} columns={[
              { title: 'Name', render: (_, o) => <><strong>{o.name}</strong><br /><Typography.Text type="secondary">{o.email}</Typography.Text></> }, { title: 'Title', dataIndex: 'title' },
              { title: 'Access', render: (_, o) => (o.role === 'admin' ? <Tag tone="info">Administrator</Tag> : `${o.keys.length} of ${Object.keys(keys).length} permissions`) },
              { title: 'Agencies', render: (_, o) => o.scope_agency ?? 'All' }, { title: 'Two-step verification', render: (_, o) => <Tag tone={o.passkeys || o.two_factor ? 'good' : 'warn'}>{o.passkeys ? 'Passkey' : o.two_factor ? 'On' : 'Off'}</Tag> }, { title: 'Training and agreements', render: (_, o) => (o.trained_on && o.confidentiality_on && (!o.contractor || o.subcontractor_on) ? <>Trained {formatDate(o.trained_on)}</> : <Tag tone="warn">Incomplete</Tag>) }, { title: 'End date', render: (_, o) => formatDate(o.ends_on) },
            ]} />
            {open && <OperatorDrawer key={open === 'new' ? 'new' : open.user_id} value={open === 'new' ? null : open} keys={keys} onClose={() => setOpen(null)} />}
          </>
        )}
      </QueryState>
    </Page>
  );
}

function OperatorDrawer({ value, keys, onClose }: { value: Op | null; keys: Record<string, string>; onClose: () => void }) {
  const [form] = Form.useForm();
  const { modal, message } = App.useApp();
  const me = useOperator().data;
  const agencies = useConsole<{ agencies: Tenant[] }>(['agencies'], '/api/console/agencies').data?.agencies ?? [];
  const { save, busy, problem } = useSave();
  const role = Form.useWatch('role', form) as string | undefined;
  const self = value?.user_id === me?.user.id;
  const contractor = Form.useWatch('contractor', form) as boolean | undefined; const PAPERS = ['trained_on', 'confidentiality_on', 'contractor', 'subcontractor_on'] as const;
  const submit = async (v: Record<string, unknown>) => { const papers = { trained_on: v.trained_on || null, confidentiality_on: v.confidentiality_on || null, contractor: Boolean(v.contractor), subcontractor_on: v.contractor ? v.subcontractor_on || null : null }; const rest = Object.fromEntries(Object.entries(v).filter(([k]) => !(PAPERS as readonly string[]).includes(k))); const body = { ...rest, keys: v.keys ?? value?.keys ?? [], ends_on: v.ends_on || null, scope_agency_id: v.scope_agency_id ?? null }; if (await save(value ? `/api/console/operators/${value.user_id}` : '/api/console/operators', value ? 'PATCH' : 'POST', body, 'Operator saved') && (!value || await save(`/api/console/operators/${value.user_id}/papers`, 'PUT', papers, ''))) onClose(); };
  const removePasskeys = async () => { if (!(await askPassword(modal))) return; try { await capi(`/api/console/operators/${value!.user_id}/passkeys/remove`, { method: 'POST' }); void message.success('Passkeys removed'); onClose(); } catch (e) { void message.error(errorText(e)); } };
  const remove = () => modal.confirm({ title: `Remove ${value!.name} from the console?`, okText: 'Remove', okButtonProps: { danger: true }, onOk: async () => { try { await capi(`/api/console/operators/${value!.user_id}`, { method: 'DELETE' }); onClose(); location.reload(); } catch (e) { void message.error(errorText(e)); } } });
  return (
    <Drawer open size={560} title={value?.name ?? 'Add Operator'} onClose={onClose} extra={!self && <Space>{value && value.passkeys > 0 && <Button onClick={() => void removePasskeys()}>Remove passkeys</Button>}{value && <Button danger onClick={remove}>Remove</Button>}<Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></Space>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" disabled={self} onFinish={(v) => void submit(v)} initialValues={{ role: value?.role ?? 'operator', title: value?.title ?? '', keys: value?.keys ?? [], scope_agency_id: value?.scope_agency_id ?? undefined, ends_on: value?.ends_on ?? '', trained_on: value?.trained_on ?? '', confidentiality_on: value?.confidentiality_on ?? '', contractor: value?.contractor ?? false, subcontractor_on: value?.subcontractor_on ?? '' }}>
        {!value && <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Enter a valid email address.' }]}><Input maxLength={200} /></Form.Item>}
        <Form.Item name="title" label="Title"><Input maxLength={120} /></Form.Item>
        <Form.Item name="role" label="Access" required><Radio.Group options={[{ value: 'operator', label: 'Selected permissions' }, { value: 'admin', label: 'Administrator', disabled: me?.role !== 'admin' }]} /></Form.Item>
        {role !== 'admin' && <Form.Item name="keys" label="Permissions" required><Checkbox.Group className="pc-modules" options={Object.entries(keys).map(([v, label]) => ({ value: v, label }))} /></Form.Item>}
        <Form.Item name="scope_agency_id" label="Limit to one agency"><Select allowClear options={agencies.map((a) => ({ value: a.id, label: a.name }))} showSearch={{ optionFilterProp: 'label' }} placeholder="All agencies" /></Form.Item>
        <Form.Item name="ends_on" label="End date"><DayInput /></Form.Item>
        {value && <>
          <Form.Item name="trained_on" label="Privacy and security training completed"><DayInput /></Form.Item><Form.Item name="confidentiality_on" label="Confidentiality agreement signed"><DayInput /></Form.Item>
          <Form.Item name="contractor" valuePropName="checked"><Checkbox>Contractor</Checkbox></Form.Item>{contractor && <Form.Item name="subcontractor_on" label="Subcontractor agreement signed"><DayInput /></Form.Item>}
        </>}
      </Form>
    </Drawer>
  );
}
