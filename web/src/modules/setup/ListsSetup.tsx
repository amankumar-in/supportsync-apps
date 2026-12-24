// Picklists: every list with the record types that offer it, and one page for each with its values in order. Precedent: Salesforce Setup, "Picklist Value Sets"
// (active and inactive values, colors, where a value is used), with the order changed by dragging as in HubSpot's property options.
import { Icon } from '../../ui/Icon';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Result, Select, Skeleton, Space, Tabs, Tag, type FormInstance } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { PicklistOption } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import '../../styles/crm.css';
import '../../styles/setup.css';
import { Facts, Head, MoreActions, Notice, Nothing, Page, Section, Status } from '../../ui/Page';
import { SortRows } from '../crm/SortRows';
import { Ask } from '../programs/Ask';
import { moveAll, MovesTo, recordsWord } from './stage-moves';

interface ListRow { key: string; label: string; locked: boolean; own: boolean; changed: boolean; values: number; stages: string | null; used_in: string[] }
const plural = (n: number, one: string) => `${formatNumber(n)} ${n === 1 ? one : `${one}s`}`;
type Value = PicklistOption & { own: boolean; records: number };
interface ListData { /** Its values can carry a sentence that says what to do. */ with_words?: boolean; /** Only the labels can be changed. */ renamed_only: boolean; standing: Record<string, number>; stage_rules: { records: string; fields: Array<{ value: string; label: string }>; roles: Array<{ value: string; label: string }> } | null; in_stages: Array<{ value: string; label: string }> | null; key: string; label: string; locked: string | null; own: boolean; changed: boolean; version: number; stages: string | null; counted: boolean; reverse: boolean; /** The standard values a new one can count as in rules and reports; null where that is not asked. */ counts_as: Array<{ value: string; label: string }> | null; used_in: Array<{ name: string; to: string | null }>; options: Value[] }
interface Uses { records: Array<{ name: string; n: number }>; uses: Array<{ kind: string; name: string; to: string | null }> }

const COLORS: Array<[string, string]> = [['default', 'No color'], ['blue', 'Blue'], ['geekblue', 'Dark blue'], ['cyan', 'Cyan'], ['green', 'Green'], ['lime', 'Lime'], ['gold', 'Gold'], ['orange', 'Orange'], ['volcano', 'Dark orange'], ['red', 'Red'], ['magenta', 'Magenta']];
const TYPE_ICONS = [['phone', 'Phone'], ['video', 'Video'], ['chat', 'Chat'], ['mail', 'Mail'], ['visit', 'Home visit'], ['group', 'Group'], ['place', 'Place'], ['car', 'Travel'], ['documents', 'Documents'], ['signature', 'Signature'], ['clock', 'Clock'], ['flag', 'Flag']] as const;
const Named = ({ color, children }: { color?: string | null; children: string }) => <Tag variant="filled" color={color && color !== 'default' ? color : undefined}>{children}</Tag>;
const days = (o: PicklistOption) => (o.start_date && o.end_date ? `${formatDate(o.start_date)} to ${formatDate(o.end_date)}` : o.start_date ? `From ${formatDate(o.start_date)}` : o.end_date ? `Until ${formatDate(o.end_date)}` : '');
const pageOf = (l: { key: string; stages: string | null }) => l.stages ?? `/setup/lists/${encodeURIComponent(l.key)}`;

export function ListsSetup() {
  const [params, setParams] = useSearchParams(); const [search, setSearch] = useState(''); const query = useQuery({ queryKey: ['picklists'], queryFn: () => act<{ lists: ListRow[] }>('list_picklists', {}) }); const old = params.get('list');
  if (old) return <Navigate to={`/setup/lists/${encodeURIComponent(old)}`} replace />;
  const all = query.data?.lists ?? []; const locked = params.get('tab') === 'locked'; const word = search.trim().toLowerCase(); const rows = all.filter((l) => l.locked === locked && `${l.label} ${l.used_in.join(' ')}`.toLowerCase().includes(word));
  return <Page>
    <Head title="Picklists" tab="Picklists" />
    <Notice of={[query.error && { tone: 'bad', title: (query.error as Error).message }]} />
    <Tabs activeKey={locked ? 'locked' : 'open'} onChange={(k) => setParams(k === 'locked' ? { tab: k } : {}, { replace: true })} items={[{ key: 'open', label: `Editable (${all.filter((l) => !l.locked).length})` }, { key: 'locked', label: `Locked (${all.filter((l) => l.locked).length})` }]} />
    <div className="ss-list-toolbar"><Input.Search allowClear placeholder="Search picklists" aria-label="Search picklists" className="ss-list-search" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
    <DataTable<ListRow> rowKey="key" loading={query.isLoading} dataSource={rows} pagination={false} opens={{ to: pageOf }} cards={['Used in', 'Active values']} locale={{ emptyText: 'No picklists' }} columns={[
      { title: 'Picklist', key: 'label', sorter: (a, b) => a.label.localeCompare(b.label), render: (_, l) => <Link className="ss-row-link" to={pageOf(l)}>{l.label}</Link> },
      { title: 'Used in', key: 'used', className: 'fs-words', render: (_, l) => (l.used_in.length > 3 ? `${l.used_in.slice(0, 2).join(', ')} and ${l.used_in.length - 2} more` : l.used_in.join(', ')) },
      { title: 'Active values', dataIndex: 'values', align: 'right', sorter: (a, b) => a.values - b.values },
      ...(locked ? [] : [{ title: 'Type', key: 'type', filters: [{ text: 'Standard', value: 'standard' }, { text: 'Standard, changed', value: 'changed' }, { text: 'Custom', value: 'own' }], onFilter: (v: unknown, l: ListRow) => v === (l.own ? 'own' : l.changed ? 'changed' : 'standard'), render: (_: unknown, l: ListRow) => (l.own ? 'Custom' : l.changed ? 'Standard, changed' : 'Standard') }]),
    ]} />
  </Page>;
}

export function ListSetup() {
  const { key = '' } = useParams(); const { refresh } = useMeta(); const { message, modal } = App.useApp(); const [params, setParams] = useSearchParams(); const [panel, setPanel] = useState<Value | 'new' | null>(null); const [problem, setProblem] = useState<string | null>(null); const [order, setOrder] = useState<string[] | null>(null); const [moving, setMoving] = useState<Value | null>(null);
  const query = useQuery({ queryKey: ['picklist', key], queryFn: () => act<ListData>('get_picklist', { key }) }); const d = query.data;
  if (query.error) return <Result status="404" title={(query.error as Error).message || 'Picklist not found'} extra={<Link to="/setup/lists"><Button type="primary">Picklists</Button></Link>} />;
  if (!d) return <Page><Skeleton active /></Page>;
  if (d.stages) return <Navigate to={d.stages} replace />;
  const reload = () => Promise.all([query.refetch(), refresh()]);
  const run = async (name: string, input: Record<string, unknown>, said: string) => { setProblem(null); try { await act(name, { key, version: d.version, ...input }); await reload(); message.success(said); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setOrder(null); } };
  // A value outside its dates is still an active one: it is offered again on its days.
  const on = (o: Value) => o.active !== false || Boolean(o.dated); const off = params.get('tab') === 'inactive'; const [active, inactive] = [d.options.filter(on), d.options.filter((o) => !on(o))]; const shown = off ? inactive : order ? order.map((v) => active.find((o) => o.value === v)!) : active; const mayEdit = !d.locked; const standing = (o: Value) => d.standing[o.value] ?? 0;
  const deactivate = (o: Value) => (standing(o) ? setMoving(o) : void run('change_picklist_value', { value: o.value, active: false }, 'Value deactivated'));
  const remove = (o: Value) => modal.confirm({ title: `Delete ${o.label}?`, content: 'The value is removed from the list.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => run('delete_picklist_value', { value: o.value }, 'Value deleted') });
  const replace = (o: Value) => { let chosen: string | undefined; modal.confirm({ title: `Replace ${o.label} on ${plural(o.records, 'record')}`, okText: 'Replace', content: <Select aria-label="Replace with" className="ss-full" placeholder="Replace with" options={active.filter((x) => x.value !== o.value).map((x) => ({ value: x.value, label: x.label }))} onChange={(v: string) => { chosen = v; }} />,
    onOk: async () => { if (!chosen) { message.error('Choose the value to use instead.'); throw new Error('no value'); } const r = await act<{ changed: number; left: number }>('replace_picklist_value', { key, value: o.value, with: chosen }); await reload(); if (r.left) setProblem(`${plural(r.left, 'record')} could not be changed.`); message.success(`${plural(r.changed, 'record')} changed`); } }); };
  const reset = () => modal.confirm({ title: 'Reset to standard values?', content: 'Labels, colors, dates and order return to the standard. Values you added become inactive.', okText: 'Reset', onOk: () => run('reset_picklist', {}, 'Picklist reset') });
  const row = (o: Value) => ({
    key: o.value, name: o.label, title: <Named color={o.color}>{o.label}</Named>, onOpen: () => setPanel(o),
    facts: [days(o) && (o.dated ? <Status tone="warn">{days(o)}</Status> : days(o)), d.reverse && o.reverse && `Other record: ${o.reverse}`, o.records > 0 && plural(o.records, 'record'), o.own && !d.own && 'Custom', o.in_stage && d.in_stages && `In ${d.in_stages.find((x) => x.value === o.in_stage)?.label ?? ''}`, o.moves_to?.length ? `Moves to ${plural(o.moves_to.length, 'stage')}` : '', o.required?.length ? `Needs ${plural(o.required.length, 'field')}` : '', o.roles?.length ? `For ${plural(o.roles.length, 'role')}` : ''],
    menu: <MoreActions label={`Actions for ${o.label}`} items={[{ key: 'edit', label: 'Edit', onClick: () => setPanel(o) }, ...(o.records > 0 && active.length > 1 && !d.stage_rules ? [{ key: 'replace', label: 'Replace on records', onClick: () => replace(o) }] : []), on(o) ? { key: 'off', label: 'Deactivate', disabled: active.length < 2, onClick: () => deactivate(o) } : { key: 'on', label: 'Activate', onClick: () => void run('change_picklist_value', { value: o.value, active: true }, 'Value activated') }, ...(o.own && d.counted ? [{ key: 'delete', label: 'Delete', danger: true, disabled: o.records > 0, onClick: () => { remove(o); } }] : [])]} />,
  });
  return <Page>
    <Head title={d.label} tab={d.label} back={{ to: '/setup/lists', label: 'Picklists' }} status={d.locked ? <Status tone="none">Locked</Status> : undefined} about={d.used_in.length > 0 && <span className="fs-used">Used in {d.used_in.map((u, i) => <span key={u.name}>{i > 0 && ', '}{u.to ? <Link to={u.to}>{u.name}</Link> : u.name}</span>)}</span>} actions={mayEdit && <>
      <MoreActions items={[{ key: 'az', label: 'Sort A to Z', disabled: active.length < 2, onClick: () => void run('order_picklist_values', { by_label: true }, 'Order saved') }, { key: 'reset', label: 'Reset to standard', disabled: !d.changed, onClick: () => { reset(); } }]} />
      <Link to={`/setup/history?kind=picklist&item=${encodeURIComponent(key)}`}><Button>History</Button></Link><Button type="primary" onClick={() => setPanel('new')}>Add values</Button></>} />
    <Notice of={[problem && { tone: 'bad', title: problem }, d.locked && { tone: 'info', title: d.renamed_only ? 'These stages can only be renamed' : 'These values cannot be changed', why: d.locked }]} />
    {mayEdit && <Tabs activeKey={off ? 'inactive' : 'active'} onChange={(k) => setParams(k === 'inactive' ? { tab: k } : {}, { replace: true })} items={[{ key: 'active', label: `Active (${active.length})` }, { key: 'inactive', label: `Inactive (${inactive.length})` }]} />}
    {!shown.length ? <Nothing title={off ? 'No inactive values' : 'No values'} /> : mayEdit && !off
      ? <SortRows rows={shown.map(row)} onOrder={(keys) => { setOrder(keys); void run('order_picklist_values', { values: keys }, 'Order saved'); }} />
      : <ol className="crm-q">{shown.map((o) => { const r = row(o); return <li key={o.value}>{mayEdit || d.renamed_only ? <button type="button" className="crm-q-open" onClick={r.onOpen}><b>{r.title}</b><span>{o.records > 0 && plural(o.records, 'record')}</span></button> : <div className="crm-q-open"><b>{r.title}</b><span>{o.records > 0 && plural(o.records, 'record')}</span></div>}{mayEdit && r.menu}</li>; })}</ol>}
    {moving && <Ask title={`Deactivate ${moving.label}`} ok="Move and deactivate" done="Value deactivated" onClose={() => setMoving(null)} run={async (v) => { await moveAll(key, moving.value, String(v.to)); const now = await query.refetch(); await act('change_picklist_value', { key, version: now.data?.version ?? d.version, value: moving.value, active: false }); await reload(); }}><Form.Item name="to" label={`Move its ${recordsWord(standing(moving))} to`} rules={[{ required: true, message: 'Stage is required.' }]}><Select placeholder="Select stage" options={active.filter((o) => o.value !== moving.value).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item></Ask>}
    {panel === 'new' && <NewValues data={d} onClose={() => setPanel(null)} onSaved={async (said) => { setPanel(null); setProblem(null); await reload(); message.success(said); }} />}
    {panel && panel !== 'new' && <ValuePanel key={panel.value} data={d} value={panel} onClose={() => setPanel(null)} onSaved={async (said) => { setPanel(null); setProblem(null); await reload(); message.success(said); }} />}
  </Page>;
}

interface PanelProps { data: ListData; onClose: () => void; onSaved: (said: string) => Promise<unknown> }
/** Saves, and puts the server's sentence at the field it is about. */
function useSave<T>(form: FormInstance<T>, onSaved: PanelProps['onSaved']) {
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [dirty, setDirty] = useState(false); const { modal } = App.useApp();
  const save = async (name: string, input: Record<string, unknown>, said: string) => {
    setBusy(true); setProblem(null); try { await act(name, input); setDirty(false); await onSaved(said); }
    catch (e) { const at = e instanceof ApiError ? e.fields.filter((f) => form.getFieldInstance(f.path as never) !== undefined) : []; if (at.length) form.setFields(at.map((f) => ({ name: f.path as never, errors: [f.message] }))); else setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const leave = (close: () => void) => { if (!dirty) close(); else modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: close }); };
  return { save, busy, problem, setDirty, leave };
}

const CountsAs = ({ of }: { of: Array<{ value: string; label: string }> }) => <Form.Item name="counts_as" label="Counts as" extra="Rules and reports treat it as" rules={[{ required: true, message: 'Counts as is required.' }]}><Select options={of} showSearch={of.length > 7 ? { optionFilterProp: 'label' } : false} /></Form.Item>;

function NewValues({ data, onClose, onSaved }: PanelProps) {
  const [form] = Form.useForm<{ labels: string; counts_as?: string }>(); const { save, busy, problem, setDirty, leave } = useSave(form, onSaved); const close = () => leave(onClose); const linesOf = (t: string | undefined) => (t ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
  return <Drawer open size={640} className="ss-form-drawer" title="Add values" onClose={close} footer={<Space className="cp-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Add values</Button></Space>}>
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <Form form={form} layout="vertical" onValuesChange={() => setDirty(true)} onFinish={(v) => void save('add_picklist_values', { key: data.key, version: data.version, labels: linesOf(v.labels), ...(data.counts_as ? { counts_as: v.counts_as } : {}) }, linesOf(v.labels).length === 1 ? 'Value added' : 'Values added')}>
      <Form.Item name="labels" label="Values" extra="One value on each line" rules={[{ required: true, whitespace: true, message: 'Enter at least one value.' }, { validator: async (_, t) => { const long = linesOf(t as string).find((x) => x.length > 120); if (long) throw new Error('A value can have 120 characters at most.'); } }]}><Input.TextArea autoFocus autoSize={{ minRows: 6, maxRows: 16 }} /></Form.Item>
      {data.counts_as && <CountsAs of={data.counts_as} />}
    </Form>
  </Drawer>;
}

interface ValueForm { moves_to?: string[]; required?: string[]; roles?: string[]; in_stage?: string | null; counts_as?: string | null; icon?: string; label: string; color: string; start_date: string | null; end_date: string | null; reverse?: string; tells?: string }
function ValuePanel({ data, value: o, onClose, onSaved }: PanelProps & { value: Value }) {
  const [form] = Form.useForm<ValueForm>(); const { save, busy, problem, setDirty, leave } = useSave(form, onSaved); const close = () => leave(onClose); const uses = useQuery({ queryKey: ['picklist-uses', data.key, o.value, data.version], queryFn: () => act<Uses>('get_picklist_value_uses', { key: data.key, value: o.value }) });
  const u = uses.data;
  return <Drawer open size={640} className="ss-form-drawer" title={o.label} onClose={close} footer={<Space className="cp-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></Space>}>
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <Form form={form} layout="vertical" initialValues={{ label: o.label, color: o.color ?? 'default', icon: o.icon ?? 'none', start_date: o.start_date ?? null, end_date: o.end_date ?? null, reverse: o.reverse, tells: o.tells, counts_as: o.counts_as ?? null, moves_to: o.moves_to ?? [], required: o.required ?? [], roles: o.roles ?? [], in_stage: o.in_stage ?? null }} onValuesChange={() => setDirty(true)}
      onFinish={(v) => void save('change_picklist_value', { key: data.key, value: o.value, version: data.version, label: v.label, ...(data.renamed_only ? {} : { color: v.color, ...(data.key === 'task_type' ? { icon: v.icon ?? 'none' } : {}), ...(data.key === 'task_type' ? { icon: v.icon ?? 'none' } : {}), start_date: v.start_date ?? null, end_date: v.end_date ?? null, ...(data.reverse ? { reverse: v.reverse ?? null } : {}), ...(data.with_words ? { tells: v.tells?.trim() || null } : {}), ...(data.counts_as && o.own ? { counts_as: v.counts_as } : {}), ...(data.stage_rules ? { moves_to: v.moves_to ?? [], required: v.required ?? [], roles: v.roles ?? [] } : {}), ...(data.in_stages ? { in_stage: v.in_stage ?? null } : {}) }) }, 'Value saved')}>
      <Form.Item name="label" label="Label" rules={[{ required: true, whitespace: true, message: 'Label is required.' }]}><Input maxLength={120} /></Form.Item>
      {data.reverse && <Form.Item name="reverse" label="Label on the other record"><Input maxLength={120} /></Form.Item>}
      {data.counts_as && o.own && <CountsAs of={data.counts_as} />}
      {!data.renamed_only && <>
      {data.with_words && <Form.Item name="tells" label="What to do" extra="Shown to the biller on a charge with this hold"><Input.TextArea maxLength={300} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>}
      {data.in_stages && <Form.Item name="in_stage" label="Stage of the case"><Select allowClear placeholder="Any stage" options={data.in_stages} /></Form.Item>}
      {data.stage_rules && <>
        <Form.Item name="moves_to" label="Can move to"><MovesTo options={data.options} self={o.value} /></Form.Item>
        <Form.Item name="required" label="Required fields"><Select mode="multiple" allowClear placeholder="None" optionFilterProp="label" options={data.stage_rules.fields} /></Form.Item>
        <Form.Item name="roles" label="Who can move a record here"><Select mode="multiple" allowClear placeholder="Everyone who can edit" optionFilterProp="label" options={data.stage_rules.roles} /></Form.Item></>}
      <Form.Item name="color" label="Color" rules={[{ required: true, message: 'Color is required.' }]}><Select options={COLORS.map(([value, label]) => ({ value, label: <Named color={value}>{label}</Named> }))} /></Form.Item>
      {data.key === 'task_type' && <Form.Item name="icon" label="Icon"><Select options={[{ value: 'none', label: 'No icon' }, ...TYPE_ICONS.map(([value, label]) => ({ value, label: <span><Icon name={value} /> {label}</span> }))]} /></Form.Item>}
      <div className="fs-two"><Form.Item name="start_date" label="Start date"><DateInput /></Form.Item><Form.Item name="end_date" label="End date" dependencies={['start_date']} rules={[{ validator: async (_, end) => { const from = form.getFieldValue('start_date') as string | null; if (end && from && end < from) throw new Error('The end date must not be before the start date.'); } }]}><DateInput /></Form.Item></div></>}
    </Form>
    <Section title="Where used">{uses.error ? <p className="fs-none">{(uses.error as Error).message}</p> : !u ? <Skeleton active paragraph={{ rows: 2 }} title={false} /> : !u.records.length && !u.uses.length ? <p className="fs-none">{data.counted ? 'Not used' : 'Usage isn’t counted for this list'}</p>
      : <Facts items={[...u.records.map((r): [string, string] => [r.name, plural(r.n, 'record')]), ...u.uses.map((x): [string, React.ReactNode] => [x.kind, x.to ? <Link to={x.to}>{x.name}</Link> : x.name])]} />}</Section>
  </Drawer>;
}
