// The fields of one record type. Precedent: Salesforce Object Manager, “Fields & Relationships”: one list with the product's fields and the agency's own, and from
// each row where it is used, another type, off, delete and restore.
import { recordPath } from '../../platform/FieldValue';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Input, Modal, Select, type MenuProps } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { formatDate, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { FieldType } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Notice, Status } from '../../ui/Page';
import { TYPE_LABEL, typeWords, type FieldsData, type SetupField } from './field-model';
import { OriginMark } from './home/SetupItems';
import { FieldDrawer } from './FieldDrawer';

const SHOW = [['on', 'Active'], ['own', 'Custom'], ['changed', 'Changed from standard'], ['off', 'Inactive'], ['deleted', 'Deleted']] as const; type Show = (typeof SHOW)[number][0];
const fits = (f: SetupField, show: Show) => (show === 'deleted' ? f.state === 'deleted' : f.state !== 'deleted' && (show === 'on' ? f.shown : show === 'own' ? f.custom : show === 'changed' ? f.changed : !f.shown));
const accessWords = (f: SetupField) => { const v = Object.values(f.settings.access ?? {}); const hidden = v.filter((x) => x === 'hidden').length; return [f.settings.kind ? 'Protected' : f.sensitive && 'Sensitive', hidden && `Hidden from ${hidden}`, v.length - hidden && `View only for ${v.length - hidden}`].filter(Boolean).join(', '); };

export function FieldsTab({ object }: { object: string }) {
  const { message, modal } = App.useApp(); const { refresh } = useMeta(); const [params, setParams] = useSearchParams(); const [q, setQ] = useState(''); const [show, setShow] = useState<Show>('on'); const [ask, setAsk] = useState<{ what: 'uses' | 'type'; field: SetupField } | null>(null);
  const query = useQuery({ queryKey: ['record-fields', object], queryFn: () => act<FieldsData>('get_record_fields', { object }) }); const data = query.data; const open = params.get('field');
  const openField = (key: string | null) => setParams((p) => { if (key) p.set('field', key); else p.delete('field'); return p; }, { replace: !key }); const picked = data?.fields.find((f) => f.key === open && f.state !== 'deleted') ?? null;
  const rows = (data?.fields ?? []).filter((f) => fits(f, show) && `${f.label} ${f.standard_label} ${typeWords(f)}`.toLowerCase().includes(q.trim().toLowerCase())); const broken = (data?.fields ?? []).filter((f) => f.problem);
  const run = async (name: string, input: Record<string, unknown>, said: string) => { try { await act(name, { object, ...input }); await Promise.all([query.refetch(), refresh()]); message.success(said); } catch (e) { modal.error({ title: e instanceof Error ? e.message : 'Could not save.' }); } };
  const keep = (f: SetupField, shown: boolean) => ({ key: f.key, label: f.label, shown, version: f.version, settings: { ...f.settings, ...(f.custom ? {} : { help: f.help ?? undefined, required: f.required && !f.always_required }) } });
  const remove = (f: SetupField) => modal.confirm({ title: `Delete “${f.label}”?`, content: 'It is removed from every page, list, and form. The values stay on the records and come back when the field is restored.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => run('delete_record_field', { key: f.key }, 'Field deleted') });
  const items = (f: SetupField): MenuProps['items'] => (f.state === 'deleted' ? [{ key: 'restore', label: 'Restore', onClick: () => void run('restore_record_field', { key: f.key }, 'Field restored') }] : [
    { key: 'uses', label: 'Used in', onClick: () => setAsk({ what: 'uses', field: f }) }, ...(f.custom && !f.settings.formula && !f.settings.rollup ? [{ key: 'type', label: 'Change type', onClick: () => setAsk({ what: 'type', field: f }) }] : []),
    ...(f.always_required ? [] : [{ key: 'off', label: f.shown ? 'Deactivate' : 'Activate', onClick: () => void run('change_record_field', keep(f, !f.shown), f.shown ? 'Field deactivated' : 'Field activated') }]),
    ...(f.changed ? [{ key: 'reset', label: 'Reset to standard', onClick: () => modal.confirm({ title: `Reset “${f.label}” to standard?`, content: `Label, help text, and settings go back to those of “${f.standard_label}”.`, okText: 'Reset', onOk: () => run('change_record_field', { key: f.key, label: f.standard_label, shown: f.standard_shown, settings: {}, version: f.version }, 'Field reset') }) }] : []),
    ...(f.custom ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete', danger: true, onClick: () => remove(f) }] : []),
  ]);
  return <>
    <Notice of={[broken.length > 0 && { tone: 'bad', title: broken.length === 1 ? `“${broken[0]!.label}” has an error` : `${broken.length} fields have errors`, why: broken[0]!.problem, action: <Button size="small" onClick={() => openField(broken[0]!.key)}>Correct it</Button> }]} />
    <section className="pg-sheet"><div className="ss-list-toolbar"><Input.Search allowClear placeholder="Search fields" aria-label="Search fields" className="ss-list-search" value={q} onChange={(e) => setQ(e.target.value)} /><Select aria-label="Fields shown" className="fs-show" value={show} onChange={setShow} options={SHOW.map(([value, label]) => ({ value, label: data ? `${label} (${data.fields.filter((f) => fits(f, value)).length})` : label }))} /><span className="ss-toolbar-spacer" /><Button type="primary" disabled={!data} onClick={() => openField('new')}>New field</Button></div>
    <DataTable<SetupField> className="pg-rows" rowKey="key" loading={query.isLoading} pagination={false} dataSource={rows} cards={['Type', 'Origin']} opens={{ run: (f) => openField(f.key), when: (f) => f.state !== 'deleted' }} locale={{ emptyText: query.error ? (query.error as Error).message : 'No fields' }} columns={[
      { title: 'Label', key: 'label', sorter: (a, b) => a.label.localeCompare(b.label), render: (_, f) => <><strong>{f.label}</strong>{f.changed && f.label !== f.standard_label && <div className="l-faint l-block l-small">{f.standard_label}</div>}</> },
      { title: 'Type', key: 'type', sorter: (a, b) => typeWords(a).localeCompare(typeWords(b)), render: (_, f) => `${typeWords(f)}${f.settings.formula ? ', formula' : f.settings.rollup ? ', total' : ''}` },
      { title: 'Required', key: 'required', render: (_, f) => (f.required ? 'Yes' : '') },
      ...(rows.some((f) => accessWords(f)) ? [{ title: 'Access by role', key: 'access', render: (_: unknown, f: SetupField) => accessWords(f) }] : []),
      { title: 'Origin', key: 'from', render: (_, f) => { return <OriginMark of={f.custom ? 'own' : f.changed ? 'changed' : 'shipped'} />; } },
      ...(show === 'deleted' ? [{ title: 'Deleted', key: 'gone', render: (_: unknown, f: SetupField) => `${formatDate(f.deleted_at)}${f.deleted_by ? `, ${f.deleted_by}` : ''}` }] : show === 'on' ? [] : [{ title: 'Status', key: 'status', render: (_: unknown, f: SetupField) => <Status tone={f.shown ? 'good' : 'none'}>{f.shown ? 'Active' : 'Inactive'}</Status> }]),
      { title: <span className="ss-sr-only">Actions</span>, key: 'do', width: 48, render: (_, f) => <Dropdown trigger={['click']} menu={{ items: items(f) }}><Button type="text" icon={<Icon name="more" />} aria-label={`More actions for ${f.label}`} /></Dropdown> },
    ]} /></section>
    {data && (open === 'new' || picked) && <FieldDrawer key={open} data={data} field={picked} onClose={() => openField(null)} onSaved={() => query.refetch()} />}
    {ask?.what === 'uses' && <Uses object={object} field={ask.field} onClose={() => setAsk(null)} />}
    {ask?.what === 'type' && <ChangeType object={object} field={ask.field} onClose={() => setAsk(null)} run={run} />}
  </>;
}

interface Use { kind: string; name: string; to: string | null; blocks: boolean }
function Uses({ object, field, onClose }: { object: string; field: SetupField; onClose: () => void }) {
  const query = useQuery({ queryKey: ['field-uses', object, field.key], queryFn: () => act<{ uses: Use[]; records: number | null; all: number | null }>('find_field_uses', { object, key: field.key }) }); const d = query.data;
  return <Modal open title={`Where “${field.label}” is used`} onCancel={onClose} footer={<Button onClick={onClose}>Close</Button>} width={640}>
    {query.error && <Notice of={[{ tone: 'bad', title: (query.error as Error).message }]} />}
    {d && d.records !== null && <p>{formatNumber(d.records)} of {formatNumber(d.all)} records have a value.</p>}
    <DataTable<Use> className="pg-rows" rowKey={(u) => u.kind + u.name + u.to} size="small" loading={query.isLoading} pagination={false} dataSource={d?.uses ?? []} opens={null} locale={{ emptyText: 'Not used anywhere else' }} columns={[{ title: 'Name', render: (_, u) => (u.to ? <Link to={u.to} onClick={onClose}><strong>{u.name}</strong></Link> : <strong>{u.name}</strong>) }, { title: 'Kind', dataIndex: 'kind' }, { title: 'Without the field', render: (_, u) => (u.blocks ? <Status tone="warn">Would stop working</Status> : 'Shows one field less') }]} />
  </Modal>;
}

interface Check { types: FieldType[]; values: number; failed: number; records: Array<{ id: string; name: string }>; too_many: boolean }
function ChangeType({ object, field, onClose, run }: { object: string; field: SetupField; onClose: () => void; run: (name: string, input: Record<string, unknown>, said: string) => Promise<void> }) {
  const [type, setType] = useState<FieldType | null>(null); const [busy, setBusy] = useState(false); const query = useQuery({ queryKey: ['field-type', object, field.key, type], queryFn: () => act<Check>('check_field_type', { object, key: field.key, type }), placeholderData: (x) => x }); const d = query.data; const no = Boolean(type && d && (d.failed || d.too_many));
  return <Modal open title={`Change the type of “${field.label}”`} okText="Change type" okButtonProps={{ disabled: !type || no || query.isFetching }} confirmLoading={busy} onCancel={onClose} onOk={async () => { setBusy(true); await run('change_field_type', { key: field.key, type }, 'Type changed'); setBusy(false); onClose(); }}>
    <p>Now: {TYPE_LABEL[field.type]}</p><Select aria-label="New type" className="ss-full ss-gap-bottom" placeholder="New type" value={type} onChange={setType} options={(d?.types ?? []).map((t) => ({ value: t, label: TYPE_LABEL[t] }))} />
    {type && d && !query.isFetching && (no ? <Notice of={[{ tone: 'bad', title: d.too_many ? 'More than 200 different values' : `${formatNumber(d.failed)} of ${formatNumber(d.values)} values cannot become ${TYPE_LABEL[type]!.toLowerCase()}`, why: d.too_many ? 'A picklist is for values that repeat.' : 'Correct them on these records first:' }]} /> : <p>{d.values ? `${formatNumber(d.values)} ${d.values === 1 ? 'value is' : 'values are'} converted. Details such as the time of a date may not come back.` : 'No record has a value yet.'}</p>)}
    {no && d && <ul>{d.records.map((r) => <li key={r.id}><Link to={recordPath(object, r.id)}>{r.name}</Link></li>)}</ul>}
  </Modal>;
}
