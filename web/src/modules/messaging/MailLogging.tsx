// A person's own Google or Microsoft 365 mailbox, connected so that mail with known contacts is logged on their records
// (HubSpot's connected inbox), and the administrator's rules for it.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Select, Switch } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { leaveFromSales } from '../../lib/sales-home';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Nothing, Section, Status } from '../../ui/Page';
import { Section as Card } from '../calendar/settings/common';
import { act } from '../cards/data';
import { errorText } from './data';

interface Own { providers: Array<{ provider: string; name: string; available: boolean }>; connections: Array<{ id: string; provider_name: string; address: string; last_synced_at: string | null; needs_sign_in: boolean; last_error: string | null }> }
const KEY = ['messaging', 'mail-logging'];

export function MailLogging() {
  const { message, modal } = App.useApp();
  const [params, setParams] = useSearchParams();
  const list = useQuery({ queryKey: KEY, queryFn: () => act('list_own_mail_logging', {}) as Promise<Own> });
  const [busy, setBusy] = useState<string | null>(null);
  const handled = useRef(false);
  // Back from the provider's sign-in page: finish once, then drop the one-time code from the address.
  useEffect(() => {
    const code = params.get('code'); const state = params.get('state'); const refused = params.get('error');
    if (handled.current || !state?.startsWith('mail-') || !(refused || code)) return;
    handled.current = true; setParams({}, { replace: true });
    if (refused) { void message.info('The mailbox was not connected.'); return; }
    act('finish_mail_logging', { state, code }).then(() => { void message.success('Mailbox connected'); void list.refetch(); }).catch((e) => void message.error(errorText(e)));
  }, [params, setParams, message, list]);
  if (list.error) return <Card title="Email logging"><Nothing title="Email logging could not load" action={<Button onClick={() => void list.refetch()}>Try again</Button>} /></Card>;
  const run = async (id: string, name: string, done: string) => { setBusy(id); try { await act(name, { id }); void message.success(done); } catch (e) { void message.error(errorText(e)); } setBusy(null); void list.refetch(); };
  const connect = async (provider: string) => {
    try { const r = await act('start_mail_logging', { provider, redirect_uri: `${window.location.origin}/settings/accounts` }) as { url: string }; leaveFromSales(); location.assign(r.url); } catch (e) { void message.error(errorText(e)); }
  };
  const providers = list.data?.providers ?? [];
  return (
    <Card title="Email logging" flush extra={<Dropdown trigger={['click']} menu={{ onClick: ({ key }) => void connect(key), items: providers.map((p) => ({ key: p.provider, disabled: !p.available, label: p.available ? p.name : `${p.name} (not connected)` })) }}><Button type="link">Connect mailbox</Button></Dropdown>}>
      {!list.isPending && !list.data?.connections.length ? <p className="l-quiet">No mailbox yet. Once you connect one, email with known contacts appears on their records.</p> : (
      <DataTable<Own['connections'][number]> opens={null} rowKey="id" pagination={false} loading={list.isPending} dataSource={list.data?.connections ?? []} cards={['Status', 'Last read']} columns={[
        { title: 'Mailbox', render: (_, c) => <><strong>{c.address}</strong><br />{c.provider_name}</> },
        { title: 'Status', render: (_, c) => <Status tone={c.needs_sign_in || c.last_error ? 'warn' : 'good'}>{c.needs_sign_in ? 'Sign in again' : c.last_error ?? 'Connected'}</Status> },
        { title: 'Last read', render: (_, c) => (c.last_synced_at ? formatDateTime(c.last_synced_at) : 'Not yet') },
        { title: '', key: 'more', width: 48, render: (_, c) => (
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'sync', label: 'Read now', disabled: busy === c.id, onClick: () => void run(c.id, 'sync_mail_logging', 'Email read') },
            { key: 'off', label: 'Disconnect', danger: true, onClick: () => modal.confirm({ title: `Disconnect ${c.address}?`, content: 'Email already on records stays.', okText: 'Disconnect', okButtonProps: { danger: true }, onOk: () => run(c.id, 'disconnect_mail_logging', 'Mailbox disconnected') }) },
          ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`More actions for ${c.address}`} /></Dropdown>
        ) },
      ]} />
      )}
    </Card>
  );
}

interface Rules { members: boolean; excluded_domains: string[] }
export function MailLoggingRules() {
  const { message } = App.useApp();
  const [form] = Form.useForm<Rules>();
  const rules = useQuery({ queryKey: [...KEY, 'rules'], queryFn: () => act('get_mail_logging_rules', {}) as Promise<Rules> });
  const [busy, setBusy] = useState(false); const [changed, setChanged] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await act('set_mail_logging_rules', { ...form.getFieldsValue() }); setChanged(false); void message.success('Email logging saved'); void rules.refetch(); } catch (e) { void message.error(errorText(e)); }
    setBusy(false);
  };
  if (!rules.data) return rules.error ? <Section title="Email logging"><Nothing title="Email logging rules could not load" action={<Button onClick={() => void rules.refetch()}>Try again</Button>} /></Section> : null;
  return (
    <Section title="Email logging" extra={changed && <Button data-saves loading={busy} onClick={() => void save()}>Save email logging</Button>}>
      <Form form={form} layout="vertical" initialValues={rules.data} onValuesChange={() => setChanged(true)}>
        <Form.Item name="members" label="Log email with members and prospective members" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="excluded_domains" label="Domains never logged"><Select mode="tags" tokenSeparators={[',', ' ']} open={false} suffixIcon={null} placeholder="example.org" /></Form.Item>
      </Form>
    </Section>
  );
}
