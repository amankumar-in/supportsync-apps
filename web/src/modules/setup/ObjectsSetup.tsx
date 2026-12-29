// Record types and how an agency shapes each: fields, page layout, list columns and names. Precedent: Salesforce Object Manager, one list of record types and
// one page for each, with its parts as tabs.
import { Stopped } from '../../platform/Stopped';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Select, Skeleton } from 'antd';
import { useCallback, useState } from 'react';
import { PartTabs } from '../../platform/Views';
import { Link, useParams, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import type { ObjectDef } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { useOrigin } from '../../platform/origin';
import { GROUPS } from '../../shell/nav';
import '../../styles/crm.css';
import '../../styles/setup.css';
import { Facts, Head, MoreActions, Notice, Page } from '../../ui/Page';
import { SortRows } from '../crm/SortRows';
import { TYPE_LABEL, type FieldsData } from './field-model';
import { FieldsTab } from './FieldsTab';
import { LayoutTab, type RecordTypeData } from './LayoutTab';

export function ObjectsSetup() {
  const origin = useOrigin<ObjectDef>('record_types', (o) => o.key, 'shipped');
  const { meta } = useMeta(); const [search, setSearch] = useState(''); const own = (o: ObjectDef) => o.fields.filter((f) => f.custom).length;
  const rows = meta.objects.filter((o) => `${o.label} ${o.plural} ${o.description ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <Page cards parts>
    <Head title="Object manager" tab="Object manager" />
    <section className="pg-sheet"><div className="ss-list-toolbar"><Input.Search allowClear placeholder="Search record types" aria-label="Search record types" className="ss-list-search" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
    <DataTable<ObjectDef> className="pg-rows" opens={{ to: (o) => `/setup/objects/${o.key}` }} rowKey="key" dataSource={rows} pagination={false} cards={['Area', 'Fields']} locale={{ emptyText: 'No record types' }} columns={[
      { title: 'Record type', key: 'plural', sorter: (a, b) => a.plural.localeCompare(b.plural), render: (_, o) => <Link className="ss-row-link" to={`/setup/objects/${o.key}`}>{o.plural}</Link> },
      { title: 'Area', key: 'group', filters: GROUPS.map((g) => ({ text: g.label, value: g.key })), onFilter: (value, o) => o.group === value, render: (_, o) => GROUPS.find((x) => x.key === o.group)?.label ?? '' },
      { title: 'Description', dataIndex: 'description', render: (v: string | null) => v && <span className="l-clamp">{v}</span> },
      { title: 'Fields', key: 'fields', align: 'right', render: (_, o) => o.fields.length },
      ...(rows.some(own) ? [{ title: 'Custom fields', key: 'own', align: 'right' as const, sorter: (a: ObjectDef, b: ObjectDef) => own(a) - own(b), render: (_: unknown, o: ObjectDef) => own(o) || '' }] : []),
      ...origin,
    ]} /></section>
  </Page>;
}

const TABS = ['fields', 'layout', 'columns', 'names', 'more'];
export function ObjectSetup() {
  const { object = '' } = useParams(); const { modal } = App.useApp(); const [params, setParams] = useSearchParams(); const [dirty, setDirty] = useState(false); const onDirty = useCallback((d: boolean) => setDirty(d), []);
  const type = useQuery({ queryKey: ['record-type', object], queryFn: () => act<RecordTypeData>('get_record_type', { object }) }); const fields = useQuery({ queryKey: ['record-fields', object], queryFn: () => act<FieldsData>('get_record_fields', { object }) });
  const tab = TABS.includes(params.get('tab') ?? '') ? params.get('tab')! : 'fields'; const go = (key: string) => setParams(key === 'fields' ? {} : { tab: key }, { replace: true }); const d = type.data; const error = type.error ?? fields.error;
  if (error) return <Stopped error={error} to={{ path: '/setup/objects', label: 'Object manager' }} />;
  if (!d || !fields.data) return <Page cards parts><Skeleton active /></Page>;
  const reload = () => Promise.all([type.refetch(), fields.refetch()]);
  return <Page cards parts>
    <Head title={d.now.plural} tab={`${d.standard.plural} setup`} back={{ to: '/setup/objects', label: 'Object manager' }} about={d.now.plural !== d.standard.plural ? `Standard label: ${d.standard.plural}` : undefined} actions={<><Link to={`/setup/history?q=${encodeURIComponent(d.standard.label)}`}><Button>History</Button></Link><Link to={`/o/${object}`}><Button>Open list</Button></Link></>} />
    <PartTabs activeKey={tab} destroyOnHidden onChange={(key) => { if (!dirty) go(key); else modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: () => { setDirty(false); go(key); } }); }} items={[
      { key: 'fields', label: 'Fields', children: <FieldsTab object={object} /> },
      { key: 'layout', label: d.draft ? 'Page layout (draft)' : 'Page layout', children: <LayoutTab data={d} fields={fields.data} reload={reload} onDirty={onDirty} /> },
      { key: 'columns', label: 'List columns', children: <ColumnsTab data={d} fields={fields.data} reload={reload} onDirty={onDirty} /> },
      { key: 'more', label: 'Related setup', children: <RelatedTab data={d} fields={fields.data} /> },
      { key: 'names', label: 'Labels', children: <NamesTab data={d} reload={reload} onDirty={onDirty} /> },
    ]} />
  </Page>;
}

/** What else shapes this record type, each one click away: its lists and stages, automations, roles, and the record types it is linked with. */
function RelatedTab({ data, fields }: { data: RecordTypeData; fields: FieldsData }) {
  const { meta, can } = useMeta(); const o = meta.objects.find((x) => x.key === data.key); const live = fields.fields.filter((f) => f.state === 'on'); const listLabel = (k: string) => meta.picklists.find((p) => p.key === k)?.label ?? k;
  const lists = [...new Set(live.map((f) => f.picklist).filter((k): k is string => Boolean(k)))]; const stage = o?.fields.find((f) => f.key === o.stageField)?.picklist; const name = (k: string) => meta.objects.find((x) => x.key === k)?.plural ?? k; const has = (k: string) => meta.objects.some((x) => x.key === k);
  const from = [...new Set(live.map((f) => f.ref).filter((k): k is string => Boolean(k) && has(k!)))]; const to = [...new Set(meta.objects.filter((x) => x.key !== data.key && x.fields.some((f) => f.ref === data.key)).map((x) => x.key))];
  const links = (keys: string[], label: (k: string) => string, path: (k: string) => string) => <span className="fs-links">{keys.map((k) => <Link key={k} to={path(k)}>{label(k)}</Link>)}</span>;
  return <div className="fs-narrow"><Facts items={[
    ...(stage ? [['Stages', <Link key="s" to={`/setup/lists/${encodeURIComponent(stage)}`}>{listLabel(stage)}</Link>] as [string, React.ReactNode]] : []),
    ...(lists.filter((k) => k !== stage).length ? [['Picklists', links(lists.filter((k) => k !== stage), listLabel, (k) => `/setup/lists/${encodeURIComponent(k)}`)] as [string, React.ReactNode]] : []),
    ...(can('automation.build') ? [['Automations', <Link key="a" to={"/setup/automation"}>Automation rules</Link>] as [string, React.ReactNode]] : []),
    ...(can('setup.roles') ? [['Permissions', <Link key="r" to="/setup/roles">Roles</Link>] as [string, React.ReactNode]] : []),
    ...(from.length ? [['Links to', links(from, name, (k) => `/setup/objects/${k}`)] as [string, React.ReactNode]] : []),
    ...(to.length ? [['Linked from', links(to, name, (k) => `/setup/objects/${k}`)] as [string, React.ReactNode]] : []),
  ]} /></div>;
}

interface TabProps { data: RecordTypeData; reload: () => Promise<unknown>; onDirty: (dirty: boolean) => void }
/** Saves one part of the record type. */
function useKeep({ data, reload, onDirty }: TabProps) {
  const { refresh } = useMeta(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (part: Record<string, unknown>) => { setBusy(true); setProblem(null); try { await act('change_record_type', { object: data.key, version: data.version, ...part }); onDirty(false); await Promise.all([reload(), refresh()]); message.success('Saved'); return true; } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); return false; } finally { setBusy(false); } };
  return { save, busy, notice: <Notice of={[problem && { tone: 'bad', title: problem }]} /> };
}
const SYSTEM = [['owner_id', 'Owner'], ['created_at', 'Created'], ['updated_at', 'Last changed']] as const;
function ColumnsTab({ fields, ...props }: TabProps & { fields: FieldsData }) {
  const { data, onDirty } = props; const now = data.now.listColumns; const [columns, setColumns] = useState(now); const { save, busy, notice } = useKeep(props); const dirty = JSON.stringify(columns) !== JSON.stringify(now);
  const set = (next: string[]) => { setColumns(next); onDirty(JSON.stringify(next) !== JSON.stringify(now)); };
  const all = new Map<string, { label: string; type: string }>([...fields.fields.filter((f) => f.state === 'on').map((f) => [f.key, { label: f.label, type: TYPE_LABEL[f.type] ?? '' }] as const), ...SYSTEM.map(([k, label]) => [k, { label, type: k === 'owner_id' ? 'User' : 'Date/time' }] as const)]); const rows = columns.filter((k) => all.has(k));
  return <div className="fs-narrow">{notice}
    <div className="ss-list-toolbar"><Select className="fs-show" aria-label="Add column" placeholder="Add column" value={null} showSearch={{ optionFilterProp: 'label' }} options={[...all].filter(([k]) => !columns.includes(k)).map(([value, f]) => ({ value, label: f.label }))} onChange={(k: string | null) => k && set([...columns, k])} /><span className="ss-toolbar-spacer" />
      <MoreActions items={[{ key: 'undo', label: 'Undo changes', disabled: !dirty, onClick: () => set(now) }, { key: 'standard', label: 'Reset to standard', disabled: !data.changed.includes('listColumns'), onClick: () => void save({ listColumns: null }).then((ok) => ok && setColumns(data.standard.listColumns)) }]} /><Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save({ listColumns: rows })}>Save</Button></div>
    <SortRows rows={rows.map((k) => ({ key: k, name: all.get(k)!.label, facts: [all.get(k)!.type], ...(rows.length > 1 ? { onRemove: () => set(columns.filter((c) => c !== k)) } : {}) }))} onOrder={set} />
  </div>;
}
/** The nouns of every page are changed in one place. */
const EVERYWHERE = ['member', 'episode', 'site'];
function NamesTab(props: TabProps) {
  const { now, key } = props.data; if (!EVERYWHERE.includes(key)) return <OwnNames {...props} />;
  return <div className="fs-narrow"><Facts items={[['Singular label', now.label], ['Plural label', now.plural]]} /><div className="ss-modal-actions"><Link to="/setup/names"><Button type="primary">Change names</Button></Link></div></div>;
}
function OwnNames(props: TabProps) {
  const { data, onDirty } = props; const [form] = Form.useForm<{ label: string; plural: string }>(); const { save, busy, notice } = useKeep(props); const changed = data.changed.some((k) => k === 'label' || k === 'plural'); const rule = (words: string) => [{ required: true, whitespace: true, message: `${words} is required.` }];
  return <div className="fs-narrow">{notice}<Form form={form} layout="vertical" initialValues={{ label: data.now.label, plural: data.now.plural }} onValuesChange={(_, v) => onDirty(v.label !== data.now.label || v.plural !== data.now.plural)} onFinish={(v) => void save(v)}>
    <Form.Item name="label" label="Singular label" extra={`Standard: ${data.standard.label}`} rules={rule('Singular label')}><Input maxLength={60} /></Form.Item><Form.Item name="plural" label="Plural label" extra={`Standard: ${data.standard.plural}`} rules={rule('Plural label')}><Input maxLength={60} /></Form.Item>
    <div className="ss-modal-actions">{changed && <Button onClick={() => void save({ label: null, plural: null }).then((ok) => ok && form.setFieldsValue({ label: data.standard.label, plural: data.standard.plural }))}>Reset to standard</Button>}<Button type="primary" htmlType="submit" loading={busy}>Save</Button></div>
  </Form></div>;
}
