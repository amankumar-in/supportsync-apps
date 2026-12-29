// Admin: who may connect to the agency's health records. Precedent: Epic's app management and MyChart's Linked Apps, with the
// organization and purpose a partner's system needs for the sharing check. Laid out after Stripe's developer pages: one title,
// its parts beside it, the list or the fields on one sheet.
import { PartsFrame } from '../../platform/PartsFrame';
import { useUnsavedView, useViews, type ViewDef } from '../../platform/Views';
import { NewButton } from '../../ui/ListBar';
import { Nothing, Page } from '../../ui/Page';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { Alert, App, Button, Checkbox, Descriptions, Drawer, Form, Input, Modal, Radio, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { LookupInput, PicklistInput } from '../../platform/FieldInput';
import '../../styles/compliance.css';
import { APP_KINDS, RESOURCE_WORDS, type ConnectedApp, type Setup } from './types';

const text = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not save. Please try again.');
/** What an agency may connect that needs an agreement with an outside party first. */
const OUTSIDE = [['Health information exchange', 'Agreement with a qualified health information organization'], ['Direct secure messaging', 'Account with a health information service provider'], ['Health plan FHIR service', 'Client ID from the health plan']];

const VIEWS: Array<ViewDef<'apps' | 'settings' | 'addresses' | 'outside'>> = [{ key: 'apps', label: 'Connected apps' }, { key: 'settings', label: 'Settings' }, { key: 'addresses', label: 'Addresses' }, { key: 'outside', label: 'Outside networks' }];

export function ConnectionsPage() {
  const { message } = App.useApp(); const { can } = useMeta(); const [form] = Form.useForm(); const [edit, setEdit] = useState<ConnectedApp | 'new' | null>(null); const [open, setOpen] = useState<string | null>(null); const [secret, setSecret] = useState<{ name: string; client: string; value: string } | null>(null); const [busy, setBusy] = useState(false); const [changed, setChanged] = useState(false); useUnsavedView(changed); const { view } = useViews(VIEWS, 'tab');
  const q = useQuery({ queryKey: ['connected-apps'], queryFn: () => api<Setup>('/api/health-exchange/setup') }); const d = q.data; if (!d) return <Page cards>{q.error ? <Alert type="error" showIcon title={text(q.error)} /> : <Skeleton active />}</Page>;
  const save = async (v: Setup['settings']) => { setBusy(true); try { await api('/api/health-exchange/settings', { method: 'PUT', json: { ...v, owner_id: v.owner_id ?? null } }); void message.success('Settings saved'); setChanged(false); } catch (e) { void message.error(text(e)); } finally { setBusy(false); } };
  const app = d.apps.find((a) => a.id === open);
  const add = () => setEdit('new');
  const actions = view === 'apps' && d.apps.length ? <NewButton words="Add app" onClick={add} /> : null;
  return (
    <PartsFrame title="Health record connections" by="tab" views={VIEWS} className="pg-rows" actions={actions}>
      {view === 'apps' && (d.apps.length ? <DataTable<ConnectedApp> rowKey="id" dataSource={d.apps} opens={{ run: (a) => setOpen(a.id) }} pagination={false} scroll={{ x: 'max-content' }} cards={['Type', 'Status']} columns={[{ title: 'App', render: (_, a) => <strong>{a.name}</strong> }, { title: 'Type', render: (_, a) => APP_KINDS[a.kind] }, { title: 'Organization', dataIndex: 'organization' }, { title: 'People connected', render: (_, a) => (a.kind === 'system' ? '' : a.people || '') }, { title: 'Requests, last 24 hours', render: (_, a) => a.day_requests || '' }, { title: 'Errors, last 24 hours', render: (_, a) => (a.day_errors ? <Tag color="red">{a.day_errors}</Tag> : '') }, { title: 'Last used', render: (_, a) => formatDateTime(a.last_used_at) }, { title: 'Status', render: (_, a) => (a.status === 'active' ? <Tag color="green">On</Tag> : <Tag>Off</Tag>) }]} />  : <Nothing sign="plugs" title="No connected apps" action={<Button type="primary" onClick={add}>Add app</Button>}>A member’s health app, a staff app or a partner’s system is added here before it can read records.</Nothing>)}
      {view === 'settings' && <Form form={form} layout="vertical" requiredMark={false} className="cp-settings" initialValues={d.settings} onValuesChange={() => setChanged(true)} onFinish={(v) => void save(v as Setup['settings'])}>
        <Form.Item name="owner_id" label="Reviewer when the member has no care manager"><Select placeholder="Choose a person" allowClear showSearch={{ optionFilterProp: 'label' }} options={d.reviewers.map((r) => ({ value: r.id, label: r.name }))} /></Form.Item>
        <h3>What members can do</h3>
        <div className="l-grid l-g8 ss-gap-bottom"><Form.Item name="member_apps" valuePropName="checked" noStyle><Checkbox>Members can connect health apps to their record</Checkbox></Form.Item><Form.Item name="share_codes" valuePropName="checked" noStyle><Checkbox>Members can share their summary with a one‑time code</Checkbox></Form.Item></div>
        <Button type="primary" htmlType="submit" loading={busy}>Save</Button>
      </Form>}
      {view === 'addresses' && <Descriptions column={1} size="small" colon={false} layout="vertical" className="cp-settings" items={[['FHIR base address', d.base], ['Sign-in address', `${d.base}/auth/authorize`], ['Token address', `${d.base}/auth/token`], ...(d.services.length ? [['Member services address', `${d.base}/services`], ['Member services description (OpenAPI)', `${d.base}/services/openapi.json`]] : []), ['Address for incoming records (C-CDA, FHIR, HL7)', `${d.base}/records`]].map(([label, value]) => ({ key: label!, label, children: <div className="l-flex l-mid l-g8 l-between ss-full"><span>{value!.replace(/\//g, '/\u200b')}</span><Typography.Text copyable={{ text: value! }} /></div> }))} /> }
      {view === 'outside' && <DataTable rowKey="0" dataSource={OUTSIDE} opens={null} pagination={false} columns={[{ title: 'Network', render: (_, r) => <><strong>{r[0]}</strong><div className="l-quiet">Needs: {r[1]!.charAt(0).toLowerCase() + r[1]!.slice(1)}</div></> }, { title: 'Status', render: () => <Tag>Not connected</Tag> }]} /> }
      {view === 'outside' && can('setup.agency') && <p className="ss-gap-top"><Link to="/admin?tab=requests&ask=missing"><Button type="primary">Ask SupportSync to connect</Button></Link></p>}
      {app && <AppDrawer app={app} onClose={() => setOpen(null)} onEdit={() => { setOpen(null); setEdit(app); }} onSecret={(value) => { setOpen(null); setSecret({ name: app.name, client: app.client_id, value }); }} />}
      {edit && <AppForm app={edit === 'new' ? null : edit} resources={d.resources} services={d.services} onClose={() => setEdit(null)} onSaved={(a, value) => { setEdit(null); if (value) setSecret({ name: a.name, client: a.client_id, value }); else { void message.success('App saved'); setOpen(a.id); } }} />}
      {secret && <Modal open title={`Client secret for ${secret.name}`} onCancel={() => setSecret(null)} closable={false} mask={{ closable: false }} footer={<Button type="primary" onClick={() => setSecret(null)}>Done</Button>}><Alert type="warning" showIcon className="ss-gap-bottom" title="Copy this secret now. It is not shown again." /><Descriptions column={1} size="small" layout="vertical" colon={false} items={[{ key: 'id', label: 'Client ID', children: <Typography.Text copyable>{secret.client}</Typography.Text> }, { key: 's', label: 'Client secret', children: <Typography.Text copyable code>{secret.value}</Typography.Text> }]} /></Modal>}
    </PartsFrame>
  );
}

interface Activity { connections: Array<{ id: string; person: string | null; connected_at: string; last_used_at: string | null }>; requests: Array<{ id: string; at: string; action: string; resource: string | null; status: number; results: number | null }> }
const ACTIONS: Record<string, string> = { read: 'Read', search: 'Search', everything: 'Read full record', receive: 'Received record', change: 'Change', GET: 'Refused', POST: 'Refused' };
function AppDrawer({ app: a, onClose, onEdit, onSecret }: { app: ConnectedApp; onClose: () => void; onEdit: () => void; onSecret: (value: string) => void }) {
  const { message, modal } = App.useApp(); const q = useQuery({ queryKey: ['connected-app', a.id], queryFn: () => api<Activity>(`/api/health-exchange/apps/${a.id}/activity`) });
  const run = async (work: () => Promise<unknown>, done: string) => { try { await work(); void message.success(done); } catch (e) { void message.error(text(e)); } }; const on = a.status === 'active';
  const flip = () => (on ? modal.confirm({ title: `Turn off ${a.name}?`, content: 'Everyone who connected it is disconnected.', okText: 'Turn off', okButtonProps: { danger: true }, onOk: () => run(() => api(`/api/health-exchange/apps/${a.id}/status`, { json: { on: false } }), 'App turned off') }) : void run(() => api(`/api/health-exchange/apps/${a.id}/status`, { json: { on: true } }), 'App turned on'));
  const rotate = () => modal.confirm({ title: 'Make a new client secret?', content: 'The current secret stops working at once.', okText: 'Make new secret', onOk: async () => { try { onSecret((await api<{ secret: string }>(`/api/health-exchange/apps/${a.id}/secret`, { json: {} })).secret); } catch (e) { void message.error(text(e)); } } });
  return (
    <Drawer open title={a.name} size="large" onClose={onClose} footer={<Space className="l-end ss-full" wrap>{a.has_secret && <Button onClick={rotate}>New client secret</Button>}<Button danger={on} onClick={flip}>{on ? 'Turn off' : 'Turn on'}</Button><Button type="primary" onClick={onEdit}>Edit</Button></Space>}>
      <Descriptions column={{ xs: 1, sm: 2 }} size="small" layout="vertical" colon={false} items={[{ key: 't', label: 'Type', children: APP_KINDS[a.kind] }, { key: 's', label: 'Status', children: on ? 'On' : 'Off' }, { key: 'c', label: 'Client ID', children: <Typography.Text copyable>{a.client_id}</Typography.Text> }, { key: 'p', label: 'Client authentication', children: a.keys ? 'Public key' : a.has_secret ? 'Client secret' : 'PKCE only' }, ...(a.organization ? [{ key: 'o', label: 'Organization', children: a.organization }] : []), ...(a.contact ? [{ key: 'k', label: 'Technical contact', children: a.contact }] : []), { key: 'r', label: 'Can read', span: 2, children: a.resources.map((r) => RESOURCE_WORDS[r] ?? r).join(', ') || 'Nothing' }, ...(a.services.length ? [{ key: 'v', label: 'Can also', span: 2, children: a.services.map((r) => RESOURCE_WORDS[r] ?? r).join(', ') }] : []), ...(a.redirect_uris.length ? [{ key: 'u', label: 'Redirect addresses', span: 2, children: a.redirect_uris.map((u) => <div key={u}>{u}</div>) }] : []), ...(a.kind === 'system' ? [{ key: 'm', label: 'Can send records to the agency', children: a.may_send ? 'Yes' : 'No' }] : [])]} />
      {a.kind !== 'system' && <><Typography.Title level={5} className="ss-gap-top">People connected</Typography.Title><DataTable rowKey="id" size="small" loading={q.isLoading} dataSource={q.data?.connections ?? []} opens={null} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: 'No connections' }} columns={[{ title: 'Person', render: (_, c) => c.person ?? '' }, { title: 'Connected', render: (_, c) => formatDateTime(c.connected_at) }, { title: 'Last used', render: (_, c) => formatDateTime(c.last_used_at) }, { title: '', render: (_, c) => <Button size="small" onClick={() => void run(() => api(`/api/health-exchange/connections/${c.id}/disconnect`, { json: {} }), 'Disconnected')}>Disconnect</Button> }]} /></>}
      <Typography.Title level={5} className="ss-gap-top">Activity</Typography.Title><DataTable rowKey="id" size="small" loading={q.isLoading} dataSource={q.data?.requests ?? []} opens={null} pagination={{ pageSize: 15, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No activity' }} columns={[{ title: 'Time', render: (_, r) => formatDateTime(r.at) }, { title: 'Action', render: (_, r) => ACTIONS[r.action] ?? r.action }, { title: 'Information', render: (_, r) => (r.resource ? RESOURCE_WORDS[r.resource] ?? r.resource : '') }, { title: 'Results', dataIndex: 'results' }, { title: 'Status', render: (_, r) => (r.status >= 400 ? <Tag color="red">{r.status}</Tag> : r.status) }]} />
    </Drawer>
  );
}

function AppForm({ app: a, resources, services, onClose, onSaved }: { app: ConnectedApp | null; resources: string[]; services: string[]; onClose: () => void; onSaved: (app: ConnectedApp, secret: string | null) => void }) {
  const [form] = Form.useForm(); const { modal } = App.useApp(); const kind = (Form.useWatch('kind', form) ?? a?.kind ?? 'member') as ConnectedApp['kind']; const proof = Form.useWatch('proof', form) as string | undefined; const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', onOk: onClose }); else onClose(); };
  const save = async (v: Record<string, unknown>) => {
    let keys: unknown; if (v.proof === 'keys' && v.keys) { try { keys = JSON.parse(String(v.keys)); } catch { setProblem('Public keys must be a JWK Set in JSON.'); return; } }
    setBusy(true); setProblem(null); const json = { name: v.name, kind, redirect_uris: String(v.redirects ?? '').split(/\s+/).filter(Boolean), launch_url: kind === 'staff' ? v.launch_url || null : null, resources: v.resources ?? [], services: kind === 'member' ? v.services ?? [] : [], organization_id: kind === 'system' ? v.organization_id ?? null : null, purpose: kind === 'system' ? v.purpose ?? null : null, contact: v.contact || null, may_send: v.may_send ?? false, may_bulk: v.may_bulk ?? false, confidential: v.proof === 'secret', ...(keys ? { keys } : {}) };
    try { const done = await api<{ app: ConnectedApp; secret?: string | null }>(a ? `/api/health-exchange/apps/${a.id}` : '/api/health-exchange/apps', { method: a ? 'PUT' : 'POST', json }); onSaved(done.app, done.secret ?? null); } catch (e) { setProblem(text(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open title={a ? `Edit ${a.name}` : 'Add app'} size="large" rootClassName="ss-form-drawer" onClose={close} destroyOnHidden footer={<Space className="l-end ss-full"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{a ? 'Save' : 'Add app'}</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark="optional" className="ss-gap-top" onFinish={(v) => void save(v as Record<string, unknown>)} initialValues={a ? { ...a, redirects: a.redirect_uris.join('\n'), proof: a.keys ? 'keys' : a.has_secret ? 'secret' : 'none' } : { kind: 'member', resources, proof: 'none', may_send: false, may_bulk: false }}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form.Item name="kind" label="Type" required><Radio.Group disabled={Boolean(a)} onChange={(e) => form.setFieldValue('proof', e.target.value === 'system' ? 'keys' : 'none')} options={Object.entries(APP_KINDS).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <div className="cp-two"><Form.Item name="name" label="App name" rules={[{ required: true, whitespace: true, message: 'App name is required.' }]}><Input maxLength={120} /></Form.Item><Form.Item name="contact" label="Technical contact"><Input maxLength={200} /></Form.Item></div>
        {kind === 'system' ? <div className="cp-two"><Form.Item name="organization_id" label="Organization" rules={[{ required: true, message: 'Organization is required.' }]}><LookupInput object="organization" initialLabel={a?.organization ?? undefined} /></Form.Item><Form.Item name="purpose" label="Purpose" rules={[{ required: true, message: 'Purpose is required.' }]}><PicklistInput picklist="disclosure_purpose" /></Form.Item></div>
          : <Form.Item name="redirects" label="Redirect addresses" extra="One per line" rules={[{ required: true, whitespace: true, message: 'Enter at least one redirect address.' }]}><Input.TextArea rows={2} /></Form.Item>}
        {kind === 'staff' && <Form.Item name="launch_url" label="Launch address"><Input maxLength={500} /></Form.Item>}
        <Form.Item name="proof" label="Client authentication" required><Radio.Group disabled={Boolean(a)} options={[...(kind === 'system' ? [] : [{ value: 'none', label: 'PKCE only' }]), { value: 'secret', label: 'Client secret' }, { value: 'keys', label: 'Public key' }]} /></Form.Item>
        {proof === 'keys' && <Form.Item name="keys" label="Public keys (JWK Set)" rules={[{ required: !a, message: 'Public keys (JWK Set) is required.' }]} extra={a ? 'Leave empty to keep the current keys' : undefined}><Input.TextArea rows={5} spellCheck={false} /></Form.Item>}
        <Form.Item name="resources" label="Can read" dependencies={['services']} rules={[({ getFieldValue }) => ({ validator: async (_, v?: string[]) => { if (!v?.length && !(kind === 'member' && (getFieldValue('services') as string[] | undefined)?.length)) throw new Error('Select what the app can read.'); } })]}><Checkbox.Group className="hx-kinds" options={resources.filter((r) => kind === 'staff' || r !== 'QuestionnaireResponse').map((r) => ({ value: r, label: RESOURCE_WORDS[r] ?? r }))} /></Form.Item>
        {kind === 'member' && services.length > 0 && <Form.Item name="services" label="Can also"><Checkbox.Group className="hx-kinds" options={services.map((r) => ({ value: r, label: RESOURCE_WORDS[r] ?? r }))} /></Form.Item>}
        {kind === 'system' && <Form.Item name="may_send" valuePropName="checked"><Checkbox>Can send records to the agency</Checkbox></Form.Item>}
        {kind === 'system' && <Form.Item name="may_bulk" valuePropName="checked"><Checkbox>Can export all members at once</Checkbox></Form.Item>}
      </Form>
    </Drawer>
  );
}
