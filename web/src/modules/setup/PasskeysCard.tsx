// Settings › Password and security › Passkeys: the first way staff sign in. Precedent: the passkey pages of Google and GitHub.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, List, Modal, Space } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Rows } from '../../ui/Cards';
import { Notice, Section } from '../../ui/Page';
import { addPasskey, deviceWord, passkeysWork } from '../../lib/passkey';

export interface MySignIn { password_expires_on: string | null; method: string | null; passkeys: number; app: boolean; app_allowed: boolean; device_keys: boolean }
export const useMySignIn = () => useQuery({ queryKey: ['me', 'sign-in'], queryFn: () => api<MySignIn>('/api/me/sign-in') });

function usePasskeys() {
  const { message, modal } = App.useApp(); const [params] = useSearchParams(); const [adding, setAdding] = useState(false); const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ name: string }>();
  const mine = useMySignIn(); const list = useQuery({ queryKey: ['me', 'passkeys'], queryFn: () => api<Array<{ id: string; name: string | null; createdAt: string | null; deviceType: string }>>('/api/auth/passkey/list-user-passkeys') });
  const again = () => { void list.refetch(); void mine.refetch(); };
  const add = async ({ name }: { name: string }) => {
    setBusy(true);
    try { if (await addPasskey(name, mine.data?.device_keys)) { setAdding(false); void message.success('Passkey added'); if (params.get('required')) { location.assign('/'); return; } again(); } }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add the passkey.'); } finally { setBusy(false); }
  };
  const remove = (k: { id: string; name: string | null }) => modal.confirm({ title: `Remove the passkey ${k.name ?? ''}?`, content: 'You can no longer sign in with it.', okText: 'Remove', okButtonProps: { danger: true },
    onOk: async () => { try { await api('/api/auth/passkey/delete-passkey', { json: { id: k.id } }); again(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not remove the passkey.'); } } });
  const needed = params.get('required') && mine.data && !mine.data.app_allowed && !list.data?.length;
  const dialog = (
      <Modal open={adding} title="Add passkey" okText="Continue" confirmLoading={busy} onCancel={() => setAdding(false)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" initialValues={{ name: deviceWord() }} onFinish={(v) => void add(v)}><Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={60} /></Form.Item></Form>
      </Modal>
  );
  return { list, mine, needed, setAdding, remove, dialog };
}

/** On the pages of the console that ask for a second step. */
export function PasskeysCard() {
  const { list, mine, needed, setAdding, remove, dialog } = usePasskeys();
  return (
    <Card title="Passkeys" extra={list.data?.length ? <Button onClick={() => setAdding(true)}>Add passkey</Button> : null}>
      {needed && <Alert type="warning" showIcon className="ss-gap-bottom" title="Your agency signs in with passkeys. Add one to continue." />}
      {mine.data?.device_keys && <Alert type="info" showIcon className="ss-gap-bottom" title="Administrators at your agency need a passkey that stays on one device, such as a security key." />}
      {!passkeysWork() ? <Alert type="info" showIcon title="This browser cannot use passkeys. Open SupportSync in a current version of Chrome, Edge, Safari or Firefox." />
        : list.data?.length ? <List dataSource={list.data} renderItem={(k) => (
          <List.Item actions={[<Button key="x" size="small" danger onClick={() => remove(k)}>Remove</Button>]}><List.Item.Meta title={k.name ?? 'Passkey'} description={[k.createdAt && `Added ${formatDate(k.createdAt)}`, k.deviceType === 'singleDevice' ? 'Stays on one device' : 'Synced to your devices'].filter(Boolean).join(' · ')} /></List.Item>)} />
          : <Space orientation="vertical"><span>Sign in with your face, fingerprint or the PIN of your device.</span><Button type="primary" loading={list.isPending} onClick={() => setAdding(true)}>Add passkey</Button></Space>}
      {dialog}
    </Card>
  );
}

/** On a person's own settings: each passkey is a row. */
export function Passkeys() {
  const { list, mine, needed, setAdding, remove, dialog } = usePasskeys(); const works = passkeysWork(); const keys = list.data ?? [];
  return (
    <>
      <Notice of={[needed && { tone: 'warn', title: 'Your agency signs in with passkeys', why: 'Add one to continue.', action: works && <Button type="primary" onClick={() => setAdding(true)}>Add passkey</Button> }, !works && { tone: 'info', title: 'This browser cannot use passkeys', why: 'Open SupportSync in a current version of Chrome, Edge, Safari or Firefox.' }]} />
      <Section title="Passkeys" extra={works && !needed && <Button type="link" className="st-link" disabled={list.isPending} onClick={() => setAdding(true)}>Add passkey</Button>}>
        <p className="l-quiet">{mine.data?.device_keys ? 'Administrators at your agency need a passkey that stays on one device, such as a security key.' : 'Sign in with your face, fingerprint or the PIN of your device.'}</p>
        {keys.length > 0 && <Rows label="Passkeys" items={keys.map((k) => ({ key: k.id, icon: 'key', tone: 'none', title: k.name ?? 'Passkey', note: [k.createdAt && `Added ${formatDate(k.createdAt)}`, k.deviceType === 'singleDevice' ? 'stays on one device' : 'synced to your devices'].filter(Boolean).join(', '), end: <Button type="link" danger className="st-link" aria-label={`Remove ${k.name ?? 'passkey'}`} onClick={() => remove(k)}>Remove</Button> }))} />}
      </Section>
      {dialog}
    </>
  );
}
