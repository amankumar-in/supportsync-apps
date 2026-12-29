// What rules may reach: the outside addresses they call, and named accesses that limit what they write. Precedent: named credentials and integration users of the leading CRM.
import { App, Button, Checkbox, Dropdown, Form, Input, Select, Skeleton, Switch } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { LookupInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Nothing, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import { FormPanel, need, type Values } from '../../programs/FormPanel';
import { Lines } from '../builder/fields';
import { useBuilderOptions } from '../shared/options';
import { useWords } from '../shared/words';
import { said, useAccesses, useDestinations, useRefreshAutomation, type Access, type AccessType, type Destination } from './data';

const named = [{ required: true, whitespace: true, message: 'Name is required.' }];
const DestinationAsk = ({ of, onClose }: { of: Destination | null; onClose: () => void }) => (
  <Ask title={of ? 'Edit destination' : 'New destination'} ok={of ? 'Save' : 'Add destination'} done={of ? 'Destination saved' : 'Destination added'} onClose={onClose} initial={{ name: of?.name, url: of?.url, organization_id: of?.organization_id ?? undefined }} run={(v) => act('save_rule_destination', { id: of?.id, name: v.name, url: v.url, organization_id: v.organization_id || null })}>
    <Form.Item name="name" label="Name" rules={named}><Input maxLength={80} /></Form.Item>
    <Form.Item name="url" label="Web address" rules={need('Web address')}><Input inputMode="url" maxLength={500} placeholder="https://" autoComplete="off" /></Form.Item>
    <Form.Item name="organization_id" label="Organization" extra="Rules about members call it only while a business associate agreement with this organization is in effect."><LookupInput object="organization" initialLabel={of?.organization ?? undefined} /></Form.Item>
  </Ask>
);

function Types({ value = [], onChange }: { value?: AccessType[]; onChange?: (v: AccessType[]) => void }) {
  const objects = useBuilderOptions().data?.objects ?? []; const used = new Set(value.map((t) => t.object));
  return <Lines<AccessType> items={value} onChange={(v) => onChange?.(v)} name="record type" addLabel="Add record type" empty="No record types" add={() => ({ object: '', create: false, change: true, delete: false, fields: [] })} render={(t, update) => {
    const def = objects.find((o) => o.key === t.object); const tick = (key: 'create' | 'change' | 'delete', label: string) => (key !== 'delete' || !def?.noDelete) && <Checkbox checked={t[key]} onChange={(e) => update({ ...t, [key]: e.target.checked })}>{label}</Checkbox>;
    return <div className="l-grid l-g8 l-min0">
      <Select aria-label="Record type" placeholder="Record type" value={t.object || undefined} options={objects.filter((o) => o.key === t.object || !used.has(o.key)).map((o) => ({ value: o.key, label: o.plural }))} showSearch={{ optionFilterProp: 'label' }} onChange={(object: string) => update({ ...t, object, fields: [], delete: false })} />
      <div className="au-ticks">{tick('create', 'Create')}{tick('change', 'Change')}{tick('delete', 'Delete')}</div>
      {def && (t.create || t.change) && <Select mode="multiple" aria-label="Fields" placeholder="Every field" value={t.fields} options={def.fields.filter((f) => !f.ruleRefuses).map((f) => ({ value: f.key, label: f.label }))} showSearch={{ optionFilterProp: 'label' }} onChange={(fields: string[]) => update({ ...t, fields })} />}
    </div>;
  }} />;
}
const AccessPanel = ({ of, onClose }: { of: Access | null; onClose: () => void }) => (
  <FormPanel title={of ? 'Edit access' : 'New access'} ok={of ? 'Save' : 'Add access'} done={of ? 'Access saved' : 'Access added'} onClose={onClose} initial={{ name: of?.name, types: of?.types ?? [] }} run={(v: Values) => act('save_rule_access', { id: of?.id, name: v.name, types: v.types })}>
    <Form.Item name="name" label="Name" rules={named}><Input maxLength={80} /></Form.Item>
    <Form.Item name="types" label="What rules may write" required rules={[{ validator: (_, v: AccessType[]) => (!v?.length ? Promise.reject(new Error('Add at least one record type.')) : v.some((t) => !t.object) ? Promise.reject(new Error('Record type is required on every line.')) : v.some((t) => !t.create && !t.change && !t.delete) ? Promise.reject(new Error('Choose what a rule may do with each record type.')) : Promise.resolve()) }]}><Types /></Form.Item>
  </FormPanel>
);

export function Reach() {
  const { can } = useMeta(); const words = useWords(); const { message, modal } = App.useApp(); const refresh = useRefreshAutomation(); const destinations = useDestinations(); const accesses = useAccesses(); const [to, setTo] = useState<Destination | 'new' | null>(null); const [access, setAccess] = useState<Access | 'new' | null>(null);
  const mayCall = can('setup.integrations'); const mayGive = can('automation.activate'); if (destinations.isLoading || accesses.isLoading) return <Skeleton active />;
  const failed = destinations.error ?? accesses.error; if (failed) return <Nothing title="This could not be loaded" action={<Button onClick={() => { void destinations.refetch(); void accesses.refetch(); }}>Try again</Button>}>{said(failed, '')}</Nothing>;
  const save = async (name: string, input: Record<string, unknown>, done: string) => { try { await act(name, input); message.success(done); await refresh(); } catch (e) { message.error(said(e)); } };
  const remove = (what: string, name: string, action: string, id: string) => modal.confirm({ title: `Delete “${name}”?`, okText: `Delete ${what}`, okButtonProps: { danger: true }, onOk: () => save(action, { id }, `${what.charAt(0).toUpperCase()}${what.slice(1)} deleted`) });
  const more = (name: string, onDelete: () => void) => <Dropdown trigger={['click']} menu={{ items: [{ key: 'delete', label: 'Delete', danger: true, onClick: onDelete }] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${name}`} /></Dropdown>;
  return (
    <>
      <Section title="Destinations" extra={mayCall && <Button icon={<Icon name="plus" />} onClick={() => setTo('new')}>New destination</Button>}>
        <DataTable<Destination> className="pg-rows" opens={mayCall ? { run: setTo } : null} rowKey="id" dataSource={destinations.data} pagination={false} cards={['on', 'members', 'rules']} locale={{ emptyText: <Nothing title="No destinations">Rules can call another system only at an address that stands here.</Nothing> }} columns={[
          { title: 'Destination', key: 'name', width: '34%', render: (_, d) => <><b>{d.name}</b><div className="l-quiet l-any">{d.url}</div></> },
          { title: 'Organization', key: 'org', render: (_, d) => d.organization ?? 'None' },
          { title: 'Rules about members', key: 'members', render: (_, d) => (d.baa.current ? <Status tone="good">{d.baa.ends ? `Until ${formatDate(d.baa.ends)}` : 'Allowed'}</Status> : <Status tone="warn">No current BAA</Status>) },
          { title: 'Used by', key: 'rules', render: (_, d) => d.rules.join(', ') || 'No rule' },
          { title: 'On', key: 'on', render: (_, d) => <Switch size="small" disabled={!mayCall} checked={d.active} aria-label={`${d.name} is on`} onChange={(active) => void save('save_rule_destination', { id: d.id, name: d.name, url: d.url, organization_id: d.organization_id, active }, active ? 'Turned on' : 'Turned off')} /> },
          ...(mayCall ? [{ key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 56, render: (_: unknown, d: Destination) => more(d.name, () => remove('destination', d.name, 'delete_rule_destination', d.id)) }] : []),
        ]} />
      </Section>
      <Section title="Access" className="au-gap" extra={mayGive && <Button icon={<Icon name="plus" />} onClick={() => setAccess('new')}>New access</Button>}>
        <DataTable<Access> className="pg-rows" opens={mayGive ? { run: setAccess } : null} rowKey="id" dataSource={accesses.data} pagination={false} cards={['types', 'rules']} locale={{ emptyText: <Nothing title="No accesses">An access limits which record types and fields a rule may write.</Nothing> }} columns={[
          { title: 'Access', key: 'name', width: '34%', render: (_, a) => <b>{a.name}</b> },
          { title: 'Record types', key: 'types', render: (_, a) => a.types.map((t) => words.typeName(t.object)).join(', ') },
          { title: 'Used by', key: 'rules', render: (_, a) => a.rules.join(', ') || 'No rule' },
          ...(mayGive ? [{ key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 56, render: (_: unknown, a: Access) => more(a.name, () => remove('access', a.name, 'delete_rule_access', a.id)) }] : []),
        ]} />
      </Section>
      {to && <DestinationAsk of={to === 'new' ? null : to} onClose={() => { setTo(null); void refresh(); }} />}
      {access && <AccessPanel of={access === 'new' ? null : access} onClose={() => { setAccess(null); void refresh(); }} />}
    </>
  );
}
