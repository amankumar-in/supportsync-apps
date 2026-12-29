// Outside calendars: a person's own connections (Settings › Connected accounts) and the agency's rules for them (Admin › Scheduling rules).
// Precedent: Calendly's Calendar connections page (accounts, which calendar entries are added to, which are checked for conflicts).
import { AppleOutlined, DownOutlined, GoogleOutlined, WindowsOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Dropdown, Empty, Form, Input, Modal, Radio, Select, Skeleton, Switch, Tag } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { fromNow } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { ApiError } from '../../lib/api';
import { leaveFromSales } from '../../lib/sales-home';
import { cal, errorText, useCalContext } from './api';
import { Failed, Loading, Row, Section } from './settings/common';

type State = 'connected' | 'choose_calendar' | 'paused' | 'sign_in' | 'error';
type Direction = 'two_way' | 'import_only' | 'export_only';
interface Provider { provider: string; name: string; available: boolean; allowed: boolean }
interface Connection {
  id: string; provider: string; provider_name: string; account_email: string | null; external_calendar_id: string | null; external_name: string | null; read_calendars: Array<{ id: string; name: string }>;
  direction: Direction; push_details: boolean; state: State; last_synced_at: string | null; last_error: string | null; retry_at: string | null;
}
interface OutsideCalendar { id: string; name: string; primary: boolean; canEdit: boolean }

const STATES: Record<State, { label: string; color?: string }> = {
  connected: { label: 'Connected', color: 'success' }, choose_calendar: { label: 'Calendar needed', color: 'warning' }, paused: { label: 'Paused' }, sign_in: { label: 'Sign-in needed', color: 'error' }, error: { label: 'Not syncing', color: 'warning' },
};
const ICONS: Record<string, React.ReactNode> = { google: <GoogleOutlined />, microsoft: <WindowsOutlined />, caldav: <AppleOutlined /> };
const DIRECTIONS: Array<{ value: Direction; label: string }> = [{ value: 'two_way', label: 'Two-way' }, { value: 'import_only', label: 'From outside calendar to SupportSync' }, { value: 'export_only', label: 'From SupportSync to outside calendar' }];
const LIST = ['cal', 'outside'] as const;

/** Settings › Connected accounts: outside calendars. */
export function OutsideCalendars() {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [finishing, setFinishing] = useState(params.has('code') && !params.get('state')?.startsWith('mail-'));
  const [editing, setEditing] = useState<Connection | null>(null);
  const [leaving, setLeaving] = useState<Connection | null>(null);
  const [apple, setApple] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const { data, isPending, error, refetch } = useQuery({ queryKey: LIST, queryFn: () => act<{ providers: Provider[]; connections: Connection[] }>('list_outside_calendars', {}) });
  const reload = useCallback(() => { void client.invalidateQueries({ queryKey: ['cal'] }); }, [client]);

  // Back from the provider's sign-in page: finish once, then drop the one-time code from the address.
  const handled = useRef(false);
  useEffect(() => {
    const code = params.get('code'); const state = params.get('state'); const refused = params.get('error');
    // A state that starts with "mail-" belongs to email logging on the same page.
    if (handled.current || state?.startsWith('mail-') || !(refused || (code && state))) return;
    handled.current = true;
    setParams({}, { replace: true });
    if (refused) { void message.info('The calendar was not connected.'); return; }
    cal<{ connection: Connection }>('/api/calendar/connections/finish', { json: { code, state } })
      .then((r) => { reload(); setEditing(r.connection); }).catch((e) => { void message.error(errorText(e)); }).finally(() => setFinishing(false));
  }, [params, setParams, message, reload]);

  const start = async (provider: string) => {
    if (provider === 'caldav') { setApple(true); return; }
    try { const r = await cal<{ url: string }>('/api/calendar/connections/start', { json: { provider, redirect_uri: `${window.location.origin}/settings/accounts` } }); leaveFromSales(); location.assign(r.url); }
    catch (e) { void message.error(errorText(e)); }
  };
  const run = async (c: Connection, name: string, input: Record<string, unknown>, done: string) => {
    setBusy(c.id);
    try { await act(name, { connection_id: c.id, ...input }); void message.success(done); } catch (e) { void message.error(errorText(e)); }
    setBusy(null); reload();
  };
  if (isPending || finishing) return <Loading />;
  if (error) return <Failed error={error} retry={() => void refetch()} />;
  const allowed = data.providers.filter((p) => p.allowed);
  const add = allowed.length > 0 && (
    <Dropdown trigger={['click']} menu={{ onClick: ({ key }) => void start(key), items: allowed.map((p) => ({ key: p.provider, icon: ICONS[p.provider], disabled: !p.available, label: p.available ? p.name : `${p.name} (not set up)` })) }}>
      <Button type="primary">Connect calendar <DownOutlined /></Button>
    </Dropdown>
  );
  return (
    <Section title="Outside calendars" extra={add || undefined} flush>
      {!data.connections.length ? <div className="cals-empty"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={allowed.length ? 'No outside calendars' : 'Your agency does not allow outside calendars'} /></div> : (
        <ul className="cals-list">
          {data.connections.map((c) => (
            <li key={c.id} className="cals-item cals-item-wrap">
              <div className="cals-item-main">
                <span className="cals-provider" aria-hidden>{ICONS[c.provider]}</span>
                <div className="cals-item-text">
                  <span className="cals-item-name">{c.account_email ?? c.provider_name}</span>
                  <span className="cals-item-sub">{[c.provider_name, c.external_name, c.read_calendars.length ? `${c.read_calendars.length} more read` : null, DIRECTIONS.find((d) => d.value === c.direction)?.label].filter(Boolean).join(' · ')}</span>
                  <span className="cals-item-sub">{c.last_synced_at ? `Last synced ${fromNow(c.last_synced_at)}` : 'Not synced yet'}</span>
                  {c.last_error && c.state !== 'connected' && <span className="cals-item-problem">{c.last_error}</span>}
                </div>
              </div>
              <div className="cals-item-actions">
                <Tag color={STATES[c.state].color}>{STATES[c.state].label}</Tag>
                {c.state === 'sign_in' ? <Button size="small" type="primary" onClick={() => void start(c.provider)}>Sign in again</Button>
                  : c.state === 'paused' ? <Button size="small" loading={busy === c.id} onClick={() => void run(c, 'change_outside_calendar', { paused: false }, 'Resumed')}>Resume</Button>
                    : <Button size="small" loading={busy === c.id} disabled={c.state === 'choose_calendar'} onClick={() => void run(c, 'sync_outside_calendar', {}, 'Synced')}>Sync now</Button>}
                <Button size="small" disabled={c.state === 'sign_in'} onClick={() => setEditing(c)}>Edit</Button>
                <Button size="small" danger type="text" onClick={() => setLeaving(c)}>Disconnect</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <EditDialog connection={editing} onClose={() => { setEditing(null); reload(); }} />}
      {leaving && <DisconnectDialog connection={leaving} onClose={() => { setLeaving(null); reload(); }} />}
      {apple && <AppleDialog onClose={() => setApple(false)} onDone={(c) => { setApple(false); reload(); setEditing(c); }} />}
    </Section>
  );
}

/** On the calendar, when an outside account has signed the person out: nothing syncs until they sign in again. */
export function SignInBanner() {
  const { data } = useQuery({ queryKey: LIST, queryFn: () => act<{ providers: Provider[]; connections: Connection[] }>('list_outside_calendars', {}), staleTime: 60_000 });
  const out = data?.connections.filter((c) => c.state === 'sign_in') ?? [];
  if (!out.length) return null;
  return <Alert type="warning" showIcon className="cal-banner-alert" title={`Sign in to ${[...new Set(out.map((c) => c.provider_name))].join(' and ')} again to keep syncing`} action={<Link to="/settings/accounts"><Button size="small">Connected accounts</Button></Link>} />;
}

/** Marks the fields a server refusal names. */
const fieldProblems = (e: unknown) => (e instanceof ApiError ? e.fields.map((f) => ({ name: f.path.split('.'), errors: [f.message] })) : []);

function EditDialog({ connection: c, onClose }: { connection: Connection; onClose: () => void }) {
  const { boot } = useCalContext();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const { data, isPending, error } = useQuery({ queryKey: ['cal', 'outside', c.id, 'calendars'], queryFn: () => act<{ calendars: OutsideCalendar[] }>('list_calendars_in_account', { connection_id: c.id }), gcTime: 0 });
  const direction = Form.useWatch('direction', form) as Direction | undefined; const main = Form.useWatch('external_calendar_id', form) as string | undefined;
  const calendars = data?.calendars ?? [];
  const details = Boolean((boot?.agency_settings as { outside_detail?: { allowed?: boolean } } | undefined)?.outside_detail?.allowed);
  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      await act('change_outside_calendar', { connection_id: c.id, ...v, read_calendar_ids: ((v.read_calendar_ids ?? []) as string[]).filter((id) => id !== v.external_calendar_id) });
      void message.success('Saved'); onClose();
      if (c.state !== 'paused') void act('sync_outside_calendar', { connection_id: c.id }).catch(() => undefined);
    } catch (e) { form.setFields(fieldProblems(e) as never); void message.error(errorText(e)); }
    setBusy(false);
  };
  return (
    <Modal open title={c.account_email ?? c.provider_name} okText="Save" onOk={() => void save()} confirmLoading={busy} okButtonProps={{ disabled: isPending || Boolean(error) }} onCancel={onClose} width={520} destroyOnHidden>
      {isPending ? <Skeleton active /> : error ? <Alert type="error" showIcon title={errorText(error)} /> : (
        <Form form={form} layout="vertical" initialValues={{ external_calendar_id: c.external_calendar_id ?? undefined, direction: c.direction, read_calendar_ids: c.read_calendars.map((r) => r.id), push_details: c.push_details }}>
          <Form.Item name="direction" required label="Sync"><Radio.Group options={DIRECTIONS} className="cals-stack-radio" /></Form.Item>
          <Form.Item name="external_calendar_id" label="Main calendar" rules={[{ required: true, message: 'Main calendar is required.' }]}>
            <Select options={calendars.map((o) => ({ value: o.id, label: o.canEdit ? o.name : `${o.name} (read-only)`, disabled: !o.canEdit && direction !== 'import_only' }))} />
          </Form.Item>
          {calendars.length > 1 && <Form.Item name="read_calendar_ids" label="Also check busy times from"><Checkbox.Group className="cals-stack-radio" options={calendars.filter((o) => o.id !== main).map((o) => ({ value: o.id, label: o.name }))} /></Form.Item>}
          {direction !== 'import_only' && (
            <Form.Item name="push_details" required label="Sync titles and details" valuePropName="checked" extra={details ? 'When off, entries show only “Appointment” or “Busy”.' : 'Off for this agency. An administrator can change this in Scheduling rules.'}><Switch disabled={!details} /></Form.Item>
          )}
          {c.state !== 'paused' && <Button type="link" size="small" className="cals-link-flush" onClick={() => { void act('change_outside_calendar', { connection_id: c.id, paused: true }).then(() => { void message.success('Paused'); onClose(); }).catch((e) => { void message.error(errorText(e)); }); }}>Pause syncing</Button>}
        </Form>
      )}
    </Modal>
  );
}

function DisconnectDialog({ connection: c, onClose }: { connection: Connection; onClose: () => void }) {
  const { message } = App.useApp();
  const [remove, setRemove] = useState(true);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await act<{ left_outside: number }>('disconnect_outside_calendar', { connection_id: c.id, remove_written: remove });
      if (r.left_outside) void message.warning(`Disconnected. ${r.left_outside} ${r.left_outside === 1 ? 'entry' : 'entries'} could not be removed from ${c.provider_name}.`); else void message.success('Disconnected');
      onClose();
    } catch (e) { void message.error(errorText(e)); setBusy(false); }
  };
  return (
    <Modal open title={`Disconnect ${c.account_email ?? c.provider_name}?`} okText="Disconnect" okButtonProps={{ danger: true }} confirmLoading={busy} onOk={() => void go()} onCancel={onClose} width={460}>
      <p>Busy time from {c.provider_name} will be removed from your calendar.</p>
      {c.direction !== 'import_only' && <Checkbox checked={remove} onChange={(e) => setRemove(e.target.checked)}>Remove SupportSync entries from {c.external_name ?? c.provider_name}</Checkbox>}
    </Modal>
  );
}

const ICLOUD = 'https://caldav.icloud.com';
function AppleDialog({ onClose, onDone }: { onClose: () => void; onDone: (c: Connection) => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const kind = Form.useWatch('kind', form) as string | undefined;
  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try { onDone((await act<{ connection: Connection }>('connect_caldav_calendar', { server: v.kind === 'icloud' ? ICLOUD : v.server, username: v.username, app_password: v.app_password })).connection); }
    catch (e) { form.setFields(fieldProblems(e) as never); void message.error(errorText(e)); setBusy(false); }
  };
  return (
    <Modal open title="Connect Apple or CalDAV calendar" okText="Connect" onOk={() => void save()} confirmLoading={busy} onCancel={onClose} width={480} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ kind: 'icloud' }} autoComplete="off">
        <Form.Item name="kind" required label="Provider"><Radio.Group options={[{ value: 'icloud', label: 'Apple iCloud' }, { value: 'other', label: 'Other CalDAV server' }]} /></Form.Item>
        {kind === 'other' && <Form.Item name="server" label="Server address" rules={[{ required: true, message: 'Server address is required.' }]}><Input placeholder="https://" /></Form.Item>}
        <Form.Item name="username" label={kind === 'other' ? 'User name' : 'Apple Account email'} rules={[{ required: true, message: `${kind === 'other' ? 'User name' : 'Apple Account email'} is required.` }]}><Input autoComplete="off" /></Form.Item>
        <Form.Item name="app_password" label="App password" extra={kind === 'other' ? undefined : 'Create one at account.apple.com, under Sign-In and Security.'} rules={[{ required: true, message: 'App password is required.' }]}><Input.Password autoComplete="new-password" /></Form.Item>
      </Form>
    </Modal>
  );
}

type RuleKey = 'google' | 'microsoft' | 'caldav' | 'ics';
interface AgencyView { roles: Array<{ key: string; name: string }>; rules: Record<RuleKey, { on: boolean; roles: string[] }>; connections: Array<{ id: string; person: string; provider_name: string; account_email: string | null; direction: Direction; push_details: boolean; state: State; last_synced_at: string | null }> }
const RULES: Array<{ key: RuleKey; label: string }> = [{ key: 'google', label: 'Google Calendar' }, { key: 'microsoft', label: 'Microsoft 365' }, { key: 'caldav', label: 'Apple and CalDAV' }, { key: 'ics', label: 'Calendar links (iCal)' }];

/** Admin › Scheduling rules: which outside calendars staff may use, and who has connected one. */
export function AgencyOutsideCalendars() {
  const { message } = App.useApp();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['cal', 'agency-outside'], queryFn: () => act<AgencyView>('list_agency_outside_calendars', {}) });
  const save = async (provider: RuleKey, on: boolean, limited: string[]) => { try { await act('set_outside_calendar_rule', { provider, on, roles: limited }); } catch (e) { void message.error(errorText(e)); } void refetch(); };
  if (isPending) return <Loading />;
  if (error) return <Failed error={error} retry={() => void refetch()} />;
  return (
    <>
      <Section title="Allowed outside calendars">
        {RULES.map(({ key, label }) => {
          const rule = data.rules[key];
          return (
            <Row key={key} label={label}>
              <div className="cals-rule">{rule.on && <Select mode="multiple" placeholder="All roles" aria-label={`Roles for ${label}`} value={rule.roles} onChange={(v) => void save(key, true, v)} options={data.roles.map((r) => ({ value: r.key, label: r.name }))} showSearch={{ optionFilterProp: 'label' }} maxTagCount="responsive" />}
              <Switch checked={rule.on} onChange={(on) => void save(key, on, rule.roles)} aria-label={`Allow ${label}`} /></div>
            </Row>
          );
        })}
      </Section>
      {data.connections.length > 0 && (
        <Section title="Connected staff calendars">
          <DataTable opens={null} size="small" rowKey="id" pagination={false} scroll={{ x: 'max-content' }} dataSource={data.connections} columns={[
            { title: 'Staff', dataIndex: 'person' }, { title: 'Provider', dataIndex: 'provider_name' }, { title: 'Account', dataIndex: 'account_email' },
            { title: 'Sync', dataIndex: 'direction', render: (v: Direction) => DIRECTIONS.find((d) => d.value === v)?.label }, { title: 'Details sent', dataIndex: 'push_details', render: (v: boolean) => (v ? 'Yes' : 'No') },
            { title: 'Status', dataIndex: 'state', render: (v: State) => <Tag color={STATES[v].color}>{STATES[v].label}</Tag> }, { title: 'Last synced', dataIndex: 'last_synced_at', render: (v: string | null) => (v ? fromNow(v) : '') },
          ]} />
        </Section>
      )}
    </>
  );
}
