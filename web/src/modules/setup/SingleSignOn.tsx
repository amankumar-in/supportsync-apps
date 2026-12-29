// Admin › Security › Single sign-on: the agency's identity providers, from adding one to requiring it of everybody.
// Precedent: "SSO with third-party IdP" of Google Workspace and the single sign-on setup of Slack: the addresses to copy, the settings, a test, then on.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, Modal, Radio, Select, Skeleton, Typography, Upload } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { ApiError } from '../../lib/api';
import { askSso } from '../../lib/sso';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Facts, MoreActions, Nothing, Notice, Section, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';

type Preset = 'microsoft' | 'google' | 'okta' | 'other'; type Kind = 'oidc' | 'saml';
interface Ours { redirect?: string; acs?: string; entity?: string; metadata?: string; start: string }
interface Domain { id: string; domain: string; verified: boolean; checked_at: string | null; record: { type: string; name: string; value: string } }
interface Settings { issuer?: string; client_id?: string; has_secret?: boolean; secret_ends_on?: string | null; entity_id?: string; sign_in_url?: string; metadata_url?: string | null; email_attribute?: string | null }
interface Provider { id: string; name: string; kind: Kind; preset: Preset; preset_name: string; status: 'draft' | 'on' | 'off'; tested: { at: string; ok: boolean; problem: string | null; email: string | null; mfa: boolean | null; fresh: boolean | null; person: string | null } | null; people: number; ends_on: string | null; ends_soon: boolean; ended: boolean; missing: string[]; settings: Settings; ours: Ours; domains: Domain[] }
interface Answer { required: boolean; local_admins: string[]; admins: Array<{ id: string; name: string; passkeys: number }>; staff: number; can_edit: boolean; providers: Provider[] }

const STATUS: Record<Provider['status'], [string, Tone]> = { draft: ['Not turned on yet', 'none'], on: ['On', 'good'], off: ['Off', 'none'] };
const PRESETS: Array<{ value: Preset; label: string; kind: Kind; name: string }> = [{ value: 'microsoft', label: 'Microsoft Entra ID', kind: 'oidc', name: 'Microsoft' }, { value: 'google', label: 'Google Workspace', kind: 'saml', name: 'Google' }, { value: 'okta', label: 'Okta', kind: 'oidc', name: 'Okta' }, { value: 'other', label: 'Another provider', kind: 'saml', name: '' }];
/** Where in the provider's own administration this is done. */
const WHERE: Record<Preset, Record<Kind, string>> = {
  microsoft: { oidc: 'In the Entra admin center, open App registrations and add a web application with this redirect URI. Then create a client secret.', saml: 'In the Entra admin center, open Enterprise applications, create your own application and set up SAML with these addresses.' },
  google: { oidc: 'In Google Cloud, create an OAuth client of the type web application with this redirect URI, for internal users only.', saml: 'In the Google Admin console, open Web and mobile apps and add a custom SAML app with these addresses. Set the name ID to the primary email.' },
  okta: { oidc: 'In the Okta Admin Console, create an app integration for OIDC and a web application with this redirect URI.', saml: 'In the Okta Admin Console, create an app integration for SAML 2.0 with these addresses.' },
  other: { oidc: 'Add a web application at your provider with this redirect URI.', saml: 'Add a SAML 2.0 application at your provider with these addresses.' },
};
const ISSUER: Record<Preset, string> = { microsoft: 'https://login.microsoftonline.com/your-tenant-id/v2.0', google: 'https://accounts.google.com', okta: 'https://your-company.okta.com', other: 'https://' };
const said = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
const Copy = ({ children }: { children: string }) => <Typography.Text copyable className="l-any">{children}</Typography.Text>;
const addresses = (kind: Kind, o: Ours): Array<[string, string]> => (kind === 'oidc' ? [['Redirect URI', o.redirect ?? '']] : [['Reply address (ACS URL)', o.acs ?? ''], ['Entity ID', o.entity ?? '']]);
/** An address to copy stands under its name, over the whole width: beside it a phone breaks it into four lines. */
const Addresses = ({ items }: { items: Array<[string, string]> }) => <div className="l-grid l-g12">{items.map(([name, value]) => <div key={name}><div className="l-quiet l-small">{name}</div><Copy>{value}</Copy></div>)}</div>;

export function SingleSignOn() {
  const { modal, message } = App.useApp(); const [params, setParams] = useSearchParams(); const [form, setForm] = useState<Provider | 'new' | null>(null); const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ['admin', 'single-sign-on'], queryFn: () => act<Answer>('show_single_sign_on', {}) }); const d = q.data;
  const open = (id: string | null) => setParams((p) => { p.set('tab', 'single-sign-on'); if (id) p.set('provider', id); else p.delete('provider'); return p; }, { replace: true });
  if (q.error) return <Nothing title="Single sign-on could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{said(q.error)}</Nothing>; if (!d) return <Skeleton active />;
  const shown = d.providers.find((p) => p.id === params.get('provider')) ?? null; const on = d.providers.some((p) => p.status === 'on');
  const release = () => modal.confirm({ title: 'Stop requiring single sign-on?', content: 'Staff can then also sign in with a passkey, or the other ways your policy allows.', okText: 'Stop requiring', onOk: async () => { try { await act('require_single_sign_on', { required: false, local_admins: d.local_admins }); } catch (e) { void message.error(said(e)); } } });
  return (
    <>
      <Notice of={d.providers.filter((p) => p.status === 'on' && p.ends_soon).map((p) => ({ tone: p.ended ? 'bad' as const : 'warn' as const, title: `The ${p.kind === 'saml' ? 'certificate' : 'client secret'} of ${p.name} ${p.ended ? 'expired' : 'expires'} on ${formatDate(p.ends_on!)}`, why: 'Renew it at the provider and save it here. Without it nobody can sign in through this provider.', action: d.can_edit && <Button onClick={() => setForm(p)}>Edit settings</Button> }))} />
      <Section title="Identity providers" extra={d.can_edit && d.providers.length > 0 && <Button onClick={() => setForm('new')}>Add provider</Button>}>
        {!d.providers.length ? <Nothing title="No identity providers" action={d.can_edit && <Button type="primary" onClick={() => setForm('new')}>Add provider</Button>}>Staff can sign in with the work account they already have, such as Microsoft, Google or Okta.</Nothing>
          : <DataTable<Provider> className="pg-rows" rowKey="id" dataSource={d.providers} pagination={false} opens={{ run: (p) => open(p.id) }} cards={['Status', 'Email domains']} columns={[
            { title: 'Name', key: 'name', render: (_, p) => <b>{p.name}</b> }, { title: 'Provider', dataIndex: 'preset_name', width: 180 }, { title: 'Status', key: 'status', width: 150, render: (_, p) => <Status tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Status> },
            { title: 'Email domains', key: 'domains', render: (_, p) => p.domains.map((x) => x.domain).join(', ') || 'None' }, { title: 'Staff using it', key: 'people', width: 130, render: (_, p) => `${p.people} of ${d.staff}` },
          ]} />}
      </Section>
      {(on || d.required) && <Section title="Require single sign-on" extra={d.can_edit && (d.required ? <><Button onClick={() => setAsking(true)}>Change administrators</Button> <Button onClick={release}>Stop requiring</Button></> : <Button onClick={() => setAsking(true)}>Require</Button>)}>
        <Facts items={[['All staff', d.required ? 'Must use single sign-on' : 'Can use single sign-on or their other ways to sign in'], d.required && ['Can sign in without it', d.admins.filter((a) => d.local_admins.includes(a.id)).map((a) => a.name).join(', ')]]} />
      </Section>}
      {form ? <ProviderForm key={form === 'new' ? 'new' : form.id} provider={form === 'new' ? null : form} close={(id) => { setForm(null); if (id) open(id); }} /> : shown && <Details p={shown} canEdit={d.can_edit} close={() => open(null)} edit={() => setForm(shown)} />}
      {asking && <Require d={d} close={() => setAsking(false)} />}
    </>
  );
}

function Require({ d, close }: { d: Answer; close: () => void }) {
  const [form] = Form.useForm<{ local_admins: string[] }>(); const [busy, setBusy] = useState(false); const { message } = App.useApp();
  const save = async (v: { local_admins: string[] }) => { setBusy(true); try { await act('require_single_sign_on', { required: true, ...v }); close(); } catch (e) { if (e instanceof ApiError && e.fields.length) form.setFields([{ name: 'local_admins', errors: [e.message] }]); else void message.error(said(e)); } finally { setBusy(false); } };
  return <Modal open title={d.required ? 'Change administrators' : 'Require single sign-on'} okText={d.required ? 'Save' : 'Require'} confirmLoading={busy} onCancel={close} onOk={() => form.submit()} destroyOnHidden>
    {!d.required && <p>Staff who signed in another way are asked to sign in again with their work account.</p>}
    <Form form={form} layout="vertical" initialValues={{ local_admins: d.local_admins }} onFinish={(v) => void save(v)}>
      <Form.Item name="local_admins" label="Administrators who can sign in without it" extra="For the day your provider is down. They use their own passkey, and the privacy officer is told each time." rules={[{ required: true, message: 'Administrators who can sign in without it is required.' }]}>
        <Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={d.admins.map((a) => ({ value: a.id, label: a.passkeys ? a.name : `${a.name} (no passkey yet)`, disabled: !a.passkeys }))} />
      </Form.Item>
    </Form>
  </Modal>;
}

function Details({ p, canEdit, close, edit }: { p: Provider; canEdit: boolean; close: () => void; edit: () => void }) {
  const { message, modal } = App.useApp(); const [busy, setBusy] = useState<string | null>(null); const [domain, setDomain] = useState(''); const [note, setNote] = useState<Record<string, string>>({}); const [problem, setProblem] = useState<string | null>(null);
  const run = async (key: string, work: () => Promise<unknown>) => { setBusy(key); try { await work(); } catch (e) { void message.error(said(e)); } finally { setBusy(null); } };
  const add = async () => { setBusy('add'); setProblem(null); try { await act('add_sign_on_domain', { provider_id: p.id, domain }); setDomain(''); } catch (e) { setProblem(said(e)); } finally { setBusy(null); } };
  const test = () => run('test', async () => { const a = await askSso(p, 'test'); if (a) void (a.ok ? message.success('The test sign-in worked') : message.error(a.message)); });
  const off = () => modal.confirm({ title: `Turn off ${p.name}?`, content: `${p.people === 1 ? '1 person uses' : `${p.people} people use`} it. Whoever is signed in through it is signed out and needs a passkey to sign in.`, okText: 'Turn off', okButtonProps: { danger: true }, onOk: () => run('on', () => act('set_identity_provider_on', { id: p.id, on: false })) });
  const remove = () => modal.confirm({ title: `Remove ${p.name}?`, content: 'Its settings are deleted. Whoever is signed in through it is signed out and needs a passkey to sign in.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run('remove', async () => { await act('remove_identity_provider', { id: p.id }); close(); }) });
  const t = p.tested;
  return (
    <Drawer open onClose={close} size={720} title={p.name} className="ss-form-drawer" extra={<Status tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Status>}
      footer={canEdit ? <div className="l-flex l-g8 l-end"><MoreActions items={[{ key: 'remove', label: 'Remove provider', danger: true, onClick: remove }]} /><Button onClick={edit}>Edit settings</Button>{p.status === 'on' ? <Button onClick={off} loading={busy === 'on'}>Turn off</Button> : <Button type="primary" disabled={p.missing.length > 0} loading={busy === 'on'} onClick={() => void run('on', () => act('set_identity_provider_on', { id: p.id, on: true }))}>Turn on</Button>}</div> : null}>
      <Notice of={[p.status !== 'on' && p.missing.length > 0 && { tone: 'info', title: 'Before you turn it on', why: `${p.missing.join('. ')}.` }]} />
      <Section title="Email domains">
        <p>Add the domains of your staff’s work email, and show that they are yours with a DNS record.</p>
        {p.domains.map((d) => <div key={d.id} className="sec-domain">
          <div className="sec-domain-head"><b>{d.domain}</b><Status tone={d.verified ? 'good' : 'warn'}>{d.verified ? 'Verified' : 'Not verified'}</Status>
            {canEdit && <span className="sec-domain-actions">{!d.verified && <Button size="small" loading={busy === d.id} onClick={() => void run(d.id, async () => { const a = await act<{ verified: boolean; message: string | null }>('verify_sign_on_domain', { id: d.id }); setNote({ ...note, [d.id]: a.message ?? '' }); })}>Verify</Button>}
              <Button size="small" type="text" danger onClick={() => void run(`${d.id}x`, () => act('remove_sign_on_domain', { id: d.id }))} loading={busy === `${d.id}x`}>Remove</Button></span>}</div>
          {!d.verified && <Facts items={[['Record type', d.record.type], ['Name', <Copy key="n">{d.record.name}</Copy>], ['Value', <Copy key="v">{d.record.value}</Copy>]]} />}
          {note[d.id] && <p className="sec-note" role="status">{note[d.id]}</p>}
        </div>)}
        {canEdit && <Form layout="vertical" onFinish={() => void add()} className="sec-add"><Form.Item label="Domain" validateStatus={problem ? 'error' : undefined} help={problem}><Input value={domain} onChange={(e) => { setDomain(e.target.value); setProblem(null); }} placeholder="example.org" maxLength={253} /></Form.Item><Button htmlType="submit" disabled={!domain.trim()} loading={busy === 'add'}>Add domain</Button></Form>}
      </Section>
      <Section title="Test" extra={canEdit && <Button onClick={() => void test()} loading={busy === 'test'}>Test sign-in</Button>}>
        {!t ? <p>Not tested since the settings were last changed.</p> : <Facts items={[['Result', t.ok ? <Status key="s" tone="good">Worked</Status> : <Status key="s" tone="bad">Failed</Status>], !t.ok && ['Reason', t.problem ?? 'Not known'], ['Tested', formatDateTime(t.at)], t.ok && ['Email from the provider', t.email ?? 'None'], t.ok && ['Staff member', t.person ?? 'Nobody on your staff list has this email'],
          t.ok && ['Second step at the provider', t.mfa ? 'Yes' : 'Not stated, so staff confirm with their passkey'], t.ok && ['Unlocking and signing', t.fresh ? 'Staff can use this account' : 'Staff use their passkey']]} />}
      </Section>
      <Section title="Settings">
        <Facts items={[['Provider', p.preset_name], ['Method', p.kind === 'oidc' ? 'OpenID Connect' : 'SAML 2.0'], p.kind === 'oidc' && ['Issuer', p.settings.issuer], p.kind === 'oidc' && ['Client ID', p.settings.client_id], p.kind === 'saml' && ['Entity ID of the provider', p.settings.entity_id], p.kind === 'saml' && ['Sign-in address', p.settings.sign_in_url], p.kind === 'saml' && ['Metadata address', p.settings.metadata_url ?? 'None. A new certificate has to be saved here by hand'],
          [p.kind === 'saml' ? 'Certificate expires' : 'Client secret expires', p.ends_on ? formatDate(p.ends_on) : 'Not recorded']]} />
      </Section>
      <Section title="For your provider" extra={p.kind === 'saml' && p.ours.metadata && <Button href={p.ours.metadata}>Download metadata</Button>}>
        <Addresses items={[...addresses(p.kind, p.ours), ['Start address, for a tile in the app list of the provider', p.ours.start]]} />
      </Section>
    </Drawer>
  );
}

interface Values { preset: Preset; kind: Kind; name: string; issuer?: string; client_id?: string; secret?: string; secret_ends_on?: string | null; from: 'address' | 'file'; metadata_url?: string; metadata?: string; own?: boolean; email_attribute?: string }
function ProviderForm({ provider, close }: { provider: Provider | null; close: (id?: string) => void }) {
  const { message, modal } = App.useApp(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [file, setFile] = useState<string | null>(null);
  const fresh = useQuery({ queryKey: ['admin', 'single-sign-on', 'new'], enabled: !provider, staleTime: Infinity, gcTime: 0, queryFn: () => act<{ id: string; ours: Ours }>('prepare_identity_provider', {}) }); const id = provider?.id ?? fresh.data?.id; const ours = provider?.ours ?? fresh.data?.ours;
  const kind = Form.useWatch('kind', form) ?? provider?.kind ?? 'oidc'; const preset = Form.useWatch('preset', form) ?? provider?.preset ?? 'microsoft'; const from = Form.useWatch('from', form) ?? 'address'; const own = Form.useWatch('own', form); const s = provider?.settings;
  const save = async (v: Values) => {
    setBusy(true);
    try {
      await act('save_identity_provider', { id, name: v.name, preset: v.preset, kind, ...(kind === 'oidc' ? { issuer: v.issuer, client_id: v.client_id, secret: v.secret || null, secret_ends_on: v.secret_ends_on ?? null } : { ...(v.from === 'file' ? { metadata: v.metadata ?? null } : { metadata_url: v.metadata_url }), email_attribute: v.own ? v.email_attribute : null }) });
      close(id);
    } catch (e) { const f = e instanceof ApiError ? e.fields : []; if (f.length) form.setFields(f.map((x) => ({ name: x.path as keyof Values, errors: [x.message] }))); else void message.error(said(e)); } finally { setBusy(false); }
  };
  const shut = () => { if (!form.isFieldsTouched()) close(provider?.id); else modal.confirm({ title: 'Close without saving?', content: 'What you entered is lost.', okText: 'Close', onOk: () => close(provider?.id) }); };
  const pick = (value: Preset) => { const x = PRESETS.find((y) => y.value === value)!; form.setFieldsValue({ kind: provider?.kind ?? x.kind, ...(form.isFieldTouched('name') ? {} : { name: x.name }), ...(value === 'google' ? { issuer: ISSUER.google } : {}) }); };
  return (
    <Drawer open onClose={shut} size={720} title={provider ? `Edit ${provider.name}` : 'Add identity provider'} className="ss-form-drawer" footer={<div className="l-flex l-g8 l-end"><Button onClick={shut}>Cancel</Button><Button type="primary" loading={busy} disabled={!id} onClick={() => form.submit()}>Save</Button></div>}>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)} initialValues={provider ? { preset: provider.preset, kind: provider.kind, name: provider.name, issuer: s?.issuer, client_id: s?.client_id, secret_ends_on: s?.secret_ends_on, from: s?.metadata_url || provider.kind === 'oidc' ? 'address' : 'file', metadata_url: s?.metadata_url ?? undefined, own: Boolean(s?.email_attribute), email_attribute: s?.email_attribute ?? undefined } : { preset: 'microsoft', kind: 'oidc', name: 'Microsoft', from: 'address' }}>
        <Form.Item name="preset" label="Provider" rules={[{ required: true, message: 'Provider is required.' }]}><Select options={PRESETS.map(({ value, label }) => ({ value, label }))} onChange={pick} /></Form.Item>
        <Form.Item name="kind" label="Method" extra={provider ? 'To change the method, add a new provider.' : undefined}><Radio.Group disabled={Boolean(provider)} options={[{ value: 'oidc', label: 'OpenID Connect' }, { value: 'saml', label: 'SAML 2.0' }]} /></Form.Item>
        <Section title="At your provider"><p>{WHERE[preset][kind]}</p>{ours && <Addresses items={addresses(kind, ours)} />}</Section>
        <Section title="Settings from your provider">
          <Form.Item name="name" label="Name" extra="Staff see it on the sign-in page: Sign in with …" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={60} /></Form.Item>
          {kind === 'oidc' ? <>
            <Form.Item name="issuer" label="Issuer" rules={[{ required: true, message: 'Issuer is required.' }]}><Input placeholder={ISSUER[preset]} maxLength={500} /></Form.Item>
            <Form.Item name="client_id" label="Client ID" rules={[{ required: true, message: 'Client ID is required.' }]}><Input maxLength={300} autoComplete="off" /></Form.Item>
            <Form.Item name="secret" label="Client secret" extra={s?.has_secret ? 'Leave empty to keep the one on file.' : 'It is not shown again after you save.'} rules={s?.has_secret ? [] : [{ required: true, message: 'Client secret is required.' }]}><Input.Password maxLength={1000} autoComplete="new-password" /></Form.Item>
            <Form.Item name="secret_ends_on" label="Client secret expires" extra="Administrators are told 30 days before."><DateInput /></Form.Item>
          </> : <>
            <Form.Item name="from" label="Metadata"><Radio.Group options={[{ value: 'address', label: 'Address' }, { value: 'file', label: 'File' }]} /></Form.Item>
            {from === 'address' ? <Form.Item name="metadata_url" label="Metadata address" extra="Read again every day, so that a new certificate is taken over by itself." rules={[{ required: true, message: 'Metadata address is required.' }]}><Input placeholder="https://" maxLength={1000} /></Form.Item>
              : <Form.Item name="metadata" label="Metadata file" rules={provider && !s?.metadata_url ? [] : [{ required: true, message: 'Metadata file is required.' }]} extra={file ?? (provider ? 'Choose a file only to replace the settings on file.' : undefined)} valuePropName="none"><Upload accept=".xml,text/xml,application/xml" maxCount={1} showUploadList={false} beforeUpload={(f) => { void f.text().then((x) => { form.setFieldValue('metadata', x); setFile(f.name); void form.validateFields(['metadata']); }); return false; }}><Button>Choose file</Button></Upload></Form.Item>}
            <Form.Item name="own" valuePropName="checked"><Checkbox>The email is in an attribute with its own name</Checkbox></Form.Item>
            {own && <Form.Item name="email_attribute" label="Email attribute" rules={[{ required: true, message: 'Email attribute is required.' }]}><Input maxLength={300} /></Form.Item>}
          </>}
        </Section>
      </Form>
    </Drawer>
  );
}
