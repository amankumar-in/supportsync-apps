// The addresses that hear of events: their events, how delivery goes, every try, and sending again. Precedent: Stripe's webhook endpoints and event deliveries.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, Radio } from 'antd';
import { useState } from 'react';
import { formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { LookupInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, MoreActions, Nothing, Notice, Section, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { Ask } from '../programs/Ask';
import { errorText } from '../visits/Ask';
import { DELIVERY, eventName, GROUPS, type Delivery, type DeliveryDetails, type DeliveryState, type EventType, type RecordType, type Webhook, type Webhooks } from './data';
import { OldSecret } from './Keys';
import { Code, type Shown } from './parts';

const stateOf = (w: Webhook): [string, Tone] => (w.state === 'paused' ? ['Paused', 'warn'] : w.failing_since ? ['Failing', 'bad'] : ['On', 'good']);

export function WebhookList({ data, types, loading, error, retry, open, onOpen, onAdd, onSecret }: { data: Webhooks | undefined; types: RecordType[]; loading: boolean; error: unknown; retry: () => void; open: string | null; onOpen: (id: string | null) => void; onAdd?: () => void; onSecret: (s: Shown) => void }) {
  if (error) return <Nothing title="The webhooks could not be loaded" action={<Button onClick={retry}>Try again</Button>}>{errorText(error)}</Nothing>;
  const w = data?.webhooks.find((x) => x.id === open); const failing = (data?.webhooks ?? []).filter((x) => x.failing_since && x.state === 'on');
  return (
    <>
      <Notice of={failing.map((x) => ({ tone: 'bad' as const, title: `“${x.name}” has not accepted events since ${formatDateTime(x.failing_since)}`, why: 'Each event is tried again for about three days.', action: <Button onClick={() => onOpen(x.id)}>Show deliveries</Button> }))} />
      <DataTable<Webhook> className="pg-rows" rowKey="id" loading={loading} dataSource={data?.webhooks ?? []} pagination={false} opens={{ run: (x) => onOpen(x.id) }} cards={['Status', 'Events', 'Last delivered']} locale={{ emptyText: <Nothing sign="send" title="No webhooks" action={onAdd && <Button onClick={onAdd}>Add webhook</Button>}>A webhook tells another system when a record changes.</Nothing> }}
        columns={[
          { title: 'Name', key: 'name', render: (_, x) => <><b>{x.name}</b><div className="dv-small l-quiet l-small l-any dv-mono l-any">{x.url}</div></> }, { title: 'Run by', key: 'by', width: 190, render: (_, x) => x.organization ?? 'Your agency' }, { title: 'Events', key: 'events', width: 90, render: (_, x) => x.events.length },
          { title: 'Status', key: 'state', width: 110, render: (_, x) => <Status tone={stateOf(x)[1]}>{stateOf(x)[0]}</Status> }, { title: 'Last delivered', key: 'last', width: 180, render: (_, x) => (x.last_ok_at ? formatDateTime(x.last_ok_at) : data?.sends ? 'None yet' : 'Simulated only') }, { title: 'Waiting', key: 'waiting', width: 90, render: (_, x) => x.waiting || '' }, { title: 'Failed', key: 'failed', width: 90, render: (_, x) => (x.failed ? <Status tone="bad">{x.failed}</Status> : '') },
        ]} />
      {w && data && <WebhookDrawer w={w} data={data} types={types} onClose={() => onOpen(null)} onSecret={onSecret} />}
    </>
  );
}

function WebhookDrawer({ w, data, types, onClose, onSecret }: { w: Webhook; data: Webhooks; types: RecordType[]; onClose: () => void; onSecret: (s: Shown) => void }) {
  const { message, modal } = App.useApp(); const [edit, setEdit] = useState(false); const [ask, setAsk] = useState(false); const [state, setState] = useState<'all' | DeliveryState>('all'); const [page, setPage] = useState(1); const [one, setOne] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['api-deliveries', w.id, state, page], placeholderData: (b) => b, queryFn: () => act<{ deliveries: Delivery[]; total: number }>('list_webhook_deliveries', { webhook_id: w.id, state: state === 'all' ? null : state, page }) });
  const run = async (work: () => Promise<unknown>, done: string) => { try { await work(); void message.success(done); } catch (e) { void message.error(errorText(e)); } };
  const test = async () => { setBusy(true); try { const d = await act<{ state: DeliveryState; status: number | null; problem: string | null }>('test_webhook', { id: w.id }); if (d.state === 'sent') void message.success(`The address answered with ${d.status}`); else if (d.state === 'simulated') void message.info('Simulated: this agency sends nothing outside'); else void message.error(d.problem ?? 'The test event did not arrive'); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  if (edit) return <WebhookForm data={data} types={types} of={w} onClose={() => setEdit(false)} onSecret={onSecret} />;
  const items = [
    { key: 'pause', label: w.state === 'on' ? 'Pause' : 'Turn on', onClick: () => void run(() => act('switch_webhook', { id: w.id, on: w.state !== 'on' }), w.state === 'on' ? 'Webhook paused' : 'Webhook turned on') }, { key: 'secret', label: 'Renew signing secret', onClick: () => setAsk(true) },
    { key: 'delete', label: 'Delete', danger: true, onClick: () => modal.confirm({ title: `Delete “${w.name}”?`, content: `Events that still wait are not sent.${w.waiting ? ` ${w.waiting} are waiting now.` : ''} This cannot be undone.`, okText: 'Delete', okButtonProps: { danger: true }, onOk: () => run(async () => { await act('delete_webhook', { id: w.id }); onClose(); }, 'Webhook deleted') }) },
  ];
  return (
    <Drawer open title={w.name} size={960} rootClassName="ss-form-drawer" onClose={onClose} extra={<Status tone={stateOf(w)[1]}>{stateOf(w)[0]}</Status>}
      footer={one ? null : <div className="l-mid l-flex l-g8 l-end"><MoreActions items={items} /><Button data-saves loading={busy} onClick={() => void test()}>Send test event</Button><Button type="primary" onClick={() => setEdit(true)}>Edit</Button></div>}>
      {one ? <DeliveryView id={one} data={data} types={types} back={() => setOne(null)} /> : <>
        <Notice of={[
          w.state === 'paused' && { tone: 'warn', title: 'Paused', why: `${w.paused_why ? `${w.paused_why} ` : ''}Events are held until you turn it on.`, action: <Button onClick={() => void run(() => act('switch_webhook', { id: w.id, on: true }), 'Webhook turned on')}>Turn on</Button> },
          w.failing_since && w.state === 'on' && { tone: 'bad', title: `No event accepted since ${formatDateTime(w.failing_since)}`, why: q.data?.deliveries.find((d) => d.problem)?.problem ?? undefined },
          w.agreement && !w.agreement.current && w.events.some((e) => data.events.find((x) => x.event === e)?.about_members !== false) && { tone: 'bad', title: 'No business associate agreement is in effect', why: `Events about members are not sent until an agreement with ${w.organization} is on file.` },
        ]} />
        <Facts items={[['Address', <span key="u" className="dv-mono l-any">{w.url}</span>], ['Run by', w.organization ?? 'Your agency'], ['Created', `${formatDateTime(w.created_at)} by ${w.created_by_name}`], w.old_until && ['Former secret stops', formatDateTime(w.old_until)], ['Events', w.events.map((e) => eventName(e, data.events, types)).join(', ')]]} />
        <Section title="Deliveries" extra={w.failed > 0 && <Button data-saves size="small" onClick={() => void run(() => act('resend_webhook_events', { failed_of: w.id }), 'Failed events are being sent again')}>Send all failed again</Button>}>
          <div className="ss-gap-bottom"><Choose view label="Which deliveries" value={state === 'simulated' || state === 'stopped' ? 'all' : state} onChange={(v) => { setState(v); setPage(1); }} options={[{ value: 'all', label: 'All' }, { value: 'waiting', label: 'Waiting' }, { value: 'sent', label: 'Delivered' }, { value: 'failed', label: 'Failed' }]} /></div>
          <DataTable<Delivery> className="pg-rows" rowKey="id" loading={q.isLoading} dataSource={q.data?.deliveries ?? []} opens={{ run: (d) => setOne(d.id) }} cards={['Result', 'Time']} locale={{ emptyText: state === 'all' ? `No events in the last ${data.days} days` : 'No deliveries with this result' }}
            pagination={(q.data?.total ?? 0) > 50 ? { current: page, pageSize: 50, total: q.data?.total, onChange: setPage, showSizeChanger: false } : false}
            columns={[{ title: 'Event', key: 'e', render: (_, d) => <><b>{eventName(d.event, data.events, types)}</b>{d.problem && <div className="dv-small l-quiet l-small l-any">{d.problem}</div>}</> }, { title: 'Result', key: 's', width: 120, render: (_, d) => <Status tone={DELIVERY[d.state][1]}>{DELIVERY[d.state][0]}</Status> }, { title: 'Response', key: 'a', width: 100, render: (_, d) => d.status ?? '' }, { title: 'Tries', dataIndex: 'tries', width: 70 }, { title: 'Next try', key: 'n', width: 170, render: (_, d) => formatDateTime(d.next_at) }, { title: 'Time', key: 't', width: 170, render: (_, d) => formatDateTime(d.event_at) }]} />
        </Section>
      </>}
      {ask && <Ask title="Renew signing secret" ok="Renew secret" done="Secret renewed" initial={{ hours: 24 }} onClose={() => setAsk(false)} run={async (v) => { const r = await act<{ secret: string }>('renew_webhook_secret', { id: w.id, hours: v.hours }); onSecret({ title: `New signing secret for ${w.name}`, secret: r.secret }); }}><OldSecret /></Ask>}
    </Drawer>
  );
}

function DeliveryView({ id, data, types, back }: { id: string; data: Webhooks; types: RecordType[]; back: () => void }) {
  const { message } = App.useApp(); const q = useQuery({ queryKey: ['api-delivery', id], queryFn: () => act<DeliveryDetails>('show_webhook_delivery', { id }) }); const d = q.data;
  const again = async () => { try { await act('resend_webhook_events', { ids: [id] }); void message.success('The event is being sent again'); back(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <div className="dv-back"><Button type="text" icon={<Icon name="back" />} onClick={back}>All deliveries</Button>{d && d.state !== 'waiting' && d.event !== 'webhook.test' && <Button data-saves onClick={() => void again()}>Send again</Button>}</div>
      {q.error ? <Nothing title="The delivery could not be loaded">{errorText(q.error)}</Nothing> : d && <>
        <Facts items={[['Event', eventName(d.event, data.events, types)], ['Result', <Status key="s" tone={DELIVERY[d.state][1]}>{DELIVERY[d.state][0]}</Status>], d.problem && ['Why', d.problem], ['Happened', formatDateTime(d.event_at)], d.next_at && ['Next try', formatDateTime(d.next_at)], d.by_name && [d.event === 'webhook.test' ? 'Sent by' : 'Sent again by', d.by_name]]} />
        <Section title={d.state === 'simulated' ? 'What would be sent' : 'What was sent'}><Code label="JSON">{JSON.stringify(JSON.parse(d.body), null, 2)}</Code></Section>
        <Section title="Tries"><DataTable className="pg-rows" rowKey="n" opens={null} pagination={false} dataSource={d.attempts} locale={{ emptyText: d.state === 'simulated' ? 'This agency sends nothing outside, so the address was not called' : 'No tries yet' }} cards={['Response', 'Time']} columns={[{ title: 'Try', dataIndex: 'n', width: 60 }, { title: 'Response', key: 'a', render: (_: unknown, a: DeliveryDetails['attempts'][number]) => a.problem ?? `Accepted with ${a.status}` }, { title: 'Duration', key: 'ms', width: 100, render: (_: unknown, a: DeliveryDetails['attempts'][number]) => `${formatNumber(a.ms)} ms` }, { title: 'Time', key: 't', width: 180, render: (_: unknown, a: DeliveryDetails['attempts'][number]) => formatDateTime(a.at) }]} /></Section>
      </>}
    </>
  );
}

/** Which events: one by one, or every change of a record type. */
function Events({ events, types, value = [], onChange, id }: { events: EventType[]; types: RecordType[]; value?: string[]; onChange?: (v: string[]) => void; id?: string }) {
  const [find, setFind] = useState(''); const [only, setOnly] = useState<'all' | 'chosen'>('all'); const words = find.trim().toLowerCase(); const has = new Set(value); const typeOf = (e: EventType) => /^(.+)\.(created|updated|deleted)$/.exec(e.event)?.[1] ?? null;
  const set = (list: string[], on: boolean) => { const next = new Set(value); for (const e of list) if (on) next.add(e); else next.delete(e); onChange?.([...next]); }; const plain = events.filter((e) => !types.some((t) => t.key === typeOf(e))); const match = (s: string) => s.toLowerCase().includes(words);
  const named = plain.filter((e) => match(`${e.label} ${e.event}`) && (only === 'all' || has.has(e.event))); const records = types.filter((t) => events.some((e) => typeOf(e) === t.key) && match(`${t.plural} ${t.label}`) && (only === 'all' || value.some((v) => v.startsWith(`${t.key}.`)))); const STEP = [['created', 'Added'], ['updated', 'Changed'], ['deleted', 'Deleted']] as const;
  return (
    <div className="dv-access" id={id}>
      <div className="dv-access-head"><Input allowClear prefix={<Icon name="search" />} placeholder="Search events" aria-label="Search events" value={find} onChange={(e) => setFind(e.target.value)} /><Choose label="Which events" value={only} onChange={(v) => setOnly(v)} options={[{ value: 'all', label: 'All' }, { value: 'chosen', label: `Chosen (${value.length})` }]} /></div>
      <div className="dv-access-list" tabIndex={0} role="group" aria-label="Events">
        {!named.length && !records.length && <p className="dv-small l-quiet l-small l-any">{only === 'chosen' && !words ? 'No events chosen' : 'No events match your search'}</p>}
        {[...new Set(named.map((e) => e.group))].map((g) => <section key={g}><h4>{GROUPS[g] ?? g}</h4>{named.filter((e) => e.group === g).map((e) => <div key={e.event} className="dv-access-row is-tick"><Checkbox checked={has.has(e.event)} onChange={(x) => set([e.event], x.target.checked)}><b>{e.label}</b>{e.when && <span className="dv-small l-quiet l-small l-any">{e.when}</span>}</Checkbox></div>)}</section>)}
        {records.length > 0 && <section><h4>Changes of records</h4>{records.map((t) => { const every = has.has(`${t.key}.*`); return <div key={t.key} className="dv-access-row"><span>{t.plural}</span><span className="dv-steps">{STEP.map(([k, l]) => <Checkbox key={k} aria-label={`${t.plural}: ${l.toLowerCase()}`} checked={every || has.has(`${t.key}.${k}`)} onChange={(x) => { const now = STEP.filter(([s]) => (s === k ? x.target.checked : every || has.has(`${t.key}.${s}`))).map(([s]) => `${t.key}.${s}`); onChange?.([...value.filter((v) => !v.startsWith(`${t.key}.`)), ...now]); }}>{l}</Checkbox>)}</span></div>; })}</section>}
      </div>
    </div>
  );
}

interface HookValues { name: string; url: string; own: boolean; organization_id?: string; events: string[] }
export function WebhookForm({ data, types, of, onClose, onSecret }: { data: Webhooks; types: RecordType[]; of: Webhook | null; onClose: () => void; onSecret: (s: Shown) => void }) {
  const [form] = Form.useForm<HookValues>(); const { modal, message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const own = Form.useWatch('own', form) ?? (of ? of.own_system : true);
  const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', content: 'What you typed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async (v: HookValues) => {
    setBusy(true); setProblem(null); const input = { name: v.name, url: v.url, own_system: v.own, organization_id: v.own ? null : v.organization_id ?? null, events: v.events };
    try { if (of) { await act('change_webhook', { id: of.id, ...input }); void message.success('Webhook saved'); onClose(); } else { const r = await act<{ secret: string }>('create_webhook', input); onSecret({ title: `Signing secret for ${v.name}`, secret: r.secret, next: 'The other system uses it to verify that events come from SupportSync.' }); } } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open title={of ? `Edit ${of.name}` : 'Add webhook'} size={640} rootClassName="ss-form-drawer" onClose={close} destroyOnHidden footer={<div className="l-mid l-flex l-g8 l-end"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{of ? 'Save' : 'Add webhook'}</Button></div>}>
      <Form<HookValues> form={form} layout="vertical" className="ss-gap-top" onFinish={(v) => void save(v)} initialValues={of ? { name: of.name, url: of.url, own: of.own_system, organization_id: of.organization_id, events: of.events } : { own: true, events: [] }}>
        <Notice of={problem ? [{ tone: 'bad', title: problem }] : []} />
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={80} /></Form.Item>
        <Form.Item name="url" label="Address" rules={[{ required: true, whitespace: true, message: 'Address is required.' }]}><Input maxLength={500} inputMode="url" placeholder="https://" spellCheck={false} /></Form.Item>
        <Form.Item name="own" label="Who runs the address"><Radio.Group options={[{ value: true, label: 'Your agency' }, { value: false, label: 'Another organization' }]} /></Form.Item>
        {!own && <Form.Item name="organization_id" label="Organization" rules={[{ required: true, message: 'Organization is required.' }]}><LookupInput object="organization" initialLabel={of?.organization ?? undefined} /></Form.Item>}
        <Form.Item name="events" label="Events" required rules={[{ validator: (_, v: string[]) => (v?.length ? Promise.resolve() : Promise.reject(new Error('Choose at least one event.'))) }]} extra="Each event contains the record ID and the time, and no personal details. The other system uses an API key to read the record."><Events events={data.events} types={types} /></Form.Item>
      </Form>
    </Drawer>
  );
}
