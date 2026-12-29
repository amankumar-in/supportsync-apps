// The keys of other systems: what each reaches, who approved it, when it was last used; making, changing, renewing, approving and ending one.
import { App, Button, Checkbox, Drawer, Form, Input, Radio } from 'antd';
import { useState } from 'react';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Facts, MoreActions, Nothing, Notice, Section, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { Ask } from '../programs/Ask';
import { errorText } from '../visits/Ask';
import { useSize } from '../../ui/size';
import { Access } from './Access';
import { NO_SCOPES, type Api, type ApiKey, type RecordType, type Scopes } from './data';
import type { Shown } from './parts';

const over = (k: ApiKey) => Boolean(k.expires_on && k.expires_on < agencyToday());
const stateOf = (k: ApiKey): [string, Tone] => (k.state === 'waiting' ? ['Waiting for approval', 'warn'] : k.state === 'declined' ? ['Declined', 'bad'] : k.state === 'ended' ? ['Ended', 'none'] : over(k) ? ['Expired', 'bad'] : ['Active', 'good']);
/** “12 record types, 3 can be changed”: what a key reaches, in the list. */
export const reachWords = (s: Scopes): string => { const all = Object.values(s.records); const write = all.filter((r) => r === 'write').length; return [`${all.length} ${all.length === 1 ? 'record type' : 'record types'}`, write ? `${write === all.length ? 'all' : write} can be changed` : 'read only'].join(', '); };

export function Keys({ api, loading, open, onOpen, onSecret }: { api: Api | undefined; loading: boolean; open: string | null; onOpen: (id: string | null) => void; onSecret: (s: Shown) => void }) {
  const [old, setOld] = useState(false); const all = api?.keys ?? []; const gone = all.filter((k) => ['ended', 'declined'].includes(k.state)); const rows = old ? gone : all.filter((k) => !gone.includes(k)); const mine = all.filter((k) => k.may_decide); const k = all.find((x) => x.id === open);
  return (
    <>
      <Notice of={mine.length ? [{ tone: 'warn', title: mine.length === 1 ? `“${mine[0]!.name}” waits for your approval` : `${mine.length} keys wait for your approval`, action: <Button onClick={() => onOpen(mine[0]!.id)}>Review</Button> }] : []} />
      {gone.length > 0 && <div className="ss-gap-bottom"><Choose view label="Which keys" value={old ? 'old' : 'now'} onChange={(v) => setOld(v === 'old')} options={[{ value: 'now', label: 'In use' }, { value: 'old', label: 'Ended' }]} /></div>}
      {!loading && rows.length === 0 ? <Nothing title={old ? 'No ended keys' : 'No API keys'}>{old ? undefined : 'A key lets another system read or change records through the API.'}</Nothing> : <DataTable<ApiKey> className="pg-rows" rowKey="id" loading={loading} dataSource={rows} pagination={false} opens={{ run: (x) => onOpen(x.id) }} cards={['Status', 'Access', 'Last used']} locale={{ emptyText: old ? 'No ended keys' : 'No API keys' }}
        columns={[
          { title: 'Name', key: 'name', render: (_, x) => <><b>{x.name}</b><div className="dv-small l-quiet l-small l-any">{x.purpose}</div></> }, { title: 'Run by', key: 'by', width: 190, render: (_, x) => x.organization ?? 'Your agency' }, { title: 'Access', key: 'access', width: 230, render: (_, x) => reachWords(x.scopes) },
          { title: 'Status', key: 'state', width: 180, render: (_, x) => <><Status tone={stateOf(x)[1]}>{stateOf(x)[0]}</Status>{x.asked && x.state === 'active' && <div className="dv-small l-quiet l-small l-any">More access asked for</div>}</> }, { title: 'Last used', key: 'used', width: 180, render: (_, x) => (x.last_used_at ? formatDateTime(x.last_used_at) : 'Never') }, { title: 'Expires', key: 'ends', width: 130, render: (_, x) => formatDate(x.expires_on) },
        ]} />}
      {k && api && <KeyDrawer api={api} k={k} onClose={() => onOpen(null)} onSecret={onSecret} />}
    </>
  );
}

function Reaches({ scopes, before, types }: { scopes: Scopes; before?: Scopes; types: RecordType[] }) {
  const rows = types.filter((t) => scopes.records[t.key]); const fresh = (t: RecordType) => before && before.records[t.key] !== scopes.records[t.key];
  const extra = [scopes.load && 'Can load many records in one job', scopes.extract && 'Can request complete extracts', scopes.amounts && 'Can see rates and billed amounts'].filter(Boolean) as string[];
  const phone = useSize() === 'phone'; const reach = (t: RecordType) => (scopes.records[t.key] === 'write' ? 'Read and change' : 'Read');
  return <>{phone ? <Facts items={rows.map((t): [string, string] => [t.plural, `${reach(t)}${fresh(t) ? ', new' : ''}`])} /> : <DataTable<RecordType> className="pg-rows" rowKey="key" opens={null} dataSource={rows} pagination={rows.length > 12 ? { pageSize: 12 } : false} cards={['Access']} columns={[{ title: 'Record type', key: 'n', render: (_, t) => <><b>{t.plural}</b>{fresh(t) && <> <Status tone="warn">New</Status></>}{t.member && <div className="dv-small l-quiet l-small l-any">About members</div>}</> }, { title: 'Access', key: 'a', width: 170, render: (_, t) => reach(t) }]} />}
    {extra.length > 0 && <ul className="dv-list">{extra.map((x) => <li key={x}>{x}</li>)}</ul>}</>;
}

function KeyDrawer({ api, k, onClose, onSecret }: { api: Api; k: ApiKey; onClose: () => void; onSecret: (s: Shown) => void }) {
  const { message } = App.useApp(); const [ask, setAsk] = useState<'decline' | 'renew' | 'end' | null>(null); const [edit, setEdit] = useState(false); const [busy, setBusy] = useState(false); const live = ['waiting', 'active'].includes(k.state);
  const approve = async () => { setBusy(true); try { await act('decide_api_key', { id: k.id, approve: true }); void message.success('Key approved'); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  if (edit) return <KeyForm api={api} of={k} onClose={() => setEdit(false)} onSecret={onSecret} />;
  const more = [api.can_manage && live && { key: 'renew', label: 'Renew secret', onClick: () => setAsk('renew') }, live && (api.can_manage || api.can_decide) && { key: 'end', label: 'End key', danger: true, onClick: () => setAsk('end') }].filter(Boolean) as Array<{ key: string; label: string; onClick: () => void }>;
  return (
    <Drawer open title={k.name} size={640} rootClassName="ss-form-drawer" onClose={onClose} extra={<Status tone={stateOf(k)[1]}>{stateOf(k)[0]}</Status>}
      footer={live ? <div className="l-mid l-flex l-g8 l-end">{more.length > 0 && <MoreActions items={more} />}{k.may_decide ? <><Button onClick={() => setAsk('decline')}>Decline</Button><Button type="primary" loading={busy} onClick={() => void approve()}>Approve</Button></> : api.can_manage && <Button type="primary" onClick={() => setEdit(true)}>Edit</Button>}</div> : null}>
      <Notice of={[
        k.state === 'waiting' && !k.may_decide && { tone: 'info', title: 'Waiting for the privacy officer', why: 'This key gives access to member records, so it must be approved before it works.' },
        k.state === 'declined' && { tone: 'bad', title: `Declined by ${k.decided_by_name}`, why: k.decline_reason }, k.state === 'active' && over(k) && { tone: 'bad', title: `Expired on ${formatDate(k.expires_on)}`, why: 'Requests with this key are refused. To use it again, edit the key and set a later date.' },
        live && k.agreement && !k.agreement.current && Object.keys(k.scopes.records).some((t) => api.record_types.find((x) => x.key === t)?.member) && { tone: 'bad', title: 'No business associate agreement is in effect', why: `Requests with this key are refused until an agreement with ${k.organization} is on file.` },
      ]} />
      <p>{k.purpose}</p>
      <Facts items={[['Run by', k.organization ?? 'Your agency'], k.contact && ['Contact', k.contact], ...k.secrets.map((s): [string, string] => ['Secret', `${s.shown}${s.ends_at ? `, stops ${formatDateTime(s.ends_at)}` : ''}`]), ['Last used', k.last_used_at ? `${formatDateTime(k.last_used_at)}${k.last_ip ? ` from ${k.last_ip}` : ''}` : 'Never'], ['Expires', k.expires_on ? formatDate(k.expires_on) : 'Never'], ['Allowed IP addresses', k.networks.join(', ') || 'Any'],
        ['Created', `${formatDateTime(k.created_at)} by ${k.created_by_name}`], k.decided_at && k.state !== 'declined' && ['Approved', `${formatDateTime(k.decided_at)} by ${k.decided_by_name}`], k.ended_at && ['Ended', `${formatDateTime(k.ended_at)} by ${k.ended_by_name}: ${k.end_reason}`]]} />
      {k.asked ? <Section title="Access asked for"><Reaches scopes={k.asked} before={k.scopes} types={api.record_types} /></Section> : <Section title="Access"><Reaches scopes={k.scopes} types={api.record_types} /></Section>}
      {ask === 'decline' && <Ask title="Decline key" ok="Decline" done="Key declined" danger onClose={() => setAsk(null)} run={(v) => act('decide_api_key', { id: k.id, approve: false, reason: v.reason })}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item></Ask>}
      {ask === 'end' && <Ask title={`End “${k.name}”`} ok="End key" done="Key ended" danger onClose={() => setAsk(null)} run={(v) => act('end_api_key', { id: k.id, reason: v.reason })}><p>Requests with this key are refused immediately. This cannot be undone.</p><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item></Ask>}
      {ask === 'renew' && <Ask title="Renew secret" ok="Renew secret" done="Secret renewed" onClose={() => setAsk(null)} initial={{ hours: 24 }} run={async (v) => { const r = await act<{ secret: string }>('renew_api_key', { id: k.id, hours: v.hours }); onSecret({ title: `New secret for ${k.name}`, secret: r.secret }); }}><OldSecret /></Ask>}
    </Drawer>
  );
}
/** How long the old secret goes on, for a key and for a webhook. */
export const OldSecret = () => <Form.Item name="hours" label="Current secret stops"><Radio.Group className="l-grid l-g8" options={[{ value: 0, label: 'At once' }, { value: 1, label: 'In 1 hour' }, { value: 24, label: 'In 24 hours' }, { value: 168, label: 'In 7 days' }]} /></Form.Item>;

interface KeyValues { name: string; purpose: string; own: boolean; organization_id?: string; contact?: string; scopes: Scopes; networks?: string; expires_on?: string | null }
export function KeyForm({ api, of, onClose, onSecret }: { api: Api; of: ApiKey | null; onClose: () => void; onSecret: (s: Shown) => void }) {
  const [form] = Form.useForm<KeyValues>(); const { modal, message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const own = Form.useWatch('own', form) ?? !of?.organization_id; const scopes = Form.useWatch('scopes', form) ?? of?.scopes ?? NO_SCOPES;
  const wide = api.record_types.some((t) => t.member && scopes.records[t.key]); const writes = Object.values(scopes.records).includes('write'); const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', content: 'What you typed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async (v: KeyValues) => {
    setBusy(true); setProblem(null); const input = { name: v.name, purpose: v.purpose, organization_id: v.own ? null : v.organization_id ?? null, contact: v.contact || null, scopes: { ...v.scopes, load: v.scopes.load && writes }, networks: (v.networks ?? '').split(/[\s,]+/).filter(Boolean), expires_on: v.expires_on ?? null };
    try {
      if (of) { const r = await act<{ waits: boolean }>('change_api_key', { id: of.id, ...input }); void message.success(r.waits ? 'Saved. The added access waits for the privacy officer.' : 'Key saved'); onClose(); return; }
      const r = await act<{ secret: string; state: string }>('create_api_key', input); onSecret({ title: `Secret for ${v.name}`, secret: r.secret, next: r.state === 'waiting' ? 'The key works after the privacy officer approves it.' : undefined });
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open title={of ? `Edit ${of.name}` : 'Create key'} size={640} rootClassName="ss-form-drawer" onClose={close} destroyOnHidden footer={<div className="l-mid l-flex l-g8 l-end"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{of ? 'Save' : 'Create key'}</Button></div>}>
      <Form<KeyValues> form={form} layout="vertical" className="ss-gap-top" onFinish={(v) => void save(v)} initialValues={of ? { name: of.name, purpose: of.purpose, own: !of.organization_id, organization_id: of.organization_id, contact: of.contact, scopes: of.asked ?? of.scopes, networks: of.networks.join('\n'), expires_on: of.expires_on } : { own: true, scopes: NO_SCOPES }}>
        <Notice of={problem ? [{ tone: 'bad', title: problem }] : []} />
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={80} placeholder="Data warehouse" /></Form.Item>
        <Form.Item name="purpose" label="What it is for" rules={[{ required: true, whitespace: true, message: 'What it is for is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        <Form.Item name="own" label="Who runs the other system"><Radio.Group options={[{ value: true, label: 'Your agency' }, { value: false, label: 'Another organization' }]} /></Form.Item>
        {!own && <Form.Item name="organization_id" label="Organization" rules={[{ required: true, message: 'Organization is required.' }]} extra={wide ? 'Records about members need a business associate agreement with this organization.' : undefined}><LookupInput object="organization" initialLabel={of?.organization ?? undefined} /></Form.Item>}
        <Form.Item name="contact" label="Technical contact"><Input maxLength={200} /></Form.Item>
        <Form.Item name="scopes" label="Access" required rules={[{ validator: (_, v: Scopes) => (Object.keys(v?.records ?? {}).length ? Promise.resolve() : Promise.reject(new Error('Choose at least one record type.'))) }]} extra={wide ? 'This key gives access to member records. It works after the privacy officer approves it.' : undefined}><Access types={api.record_types} /></Form.Item>
        <Form.Item name={['scopes', 'load']} valuePropName="checked" hidden={!writes}><Checkbox>Can load many records in one job</Checkbox></Form.Item>
        <Form.Item name={['scopes', 'extract']} valuePropName="checked"><Checkbox>Can request complete extracts, each approved by the privacy officer</Checkbox></Form.Item>
        <Form.Item name={['scopes', 'amounts']} valuePropName="checked"><Checkbox>Can see rates and billed amounts</Checkbox></Form.Item>
        <Form.Item name="networks" label="Allowed IP addresses" extra="One address or range on each line, such as 198.51.100.0/24. Leave empty to allow any."><Input.TextArea rows={2} spellCheck={false} /></Form.Item>
        <Form.Item name="expires_on" label="Expires"><DateInput /></Form.Item>
      </Form>
    </Drawer>
  );
}
