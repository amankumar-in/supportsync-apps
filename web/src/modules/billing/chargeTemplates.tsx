// Charge templates and favorite codes: the page in Billing setup, and the pieces the Add charge form uses.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { DataTable } from '../../platform/DataTable';
import { LookupInput, PicklistInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice, Status } from '../../ui/Page';
import { useDone } from './memberShared';
import { None, PanelForm, SetupPage } from './setupShared';
import { errorText, LoadError, required } from './shared';

export interface TemplateLine { service_code: string; modifiers: string[]; units: number | null; place_of_service: string | null; telehealth: boolean; /** Which diagnoses of the visit it points to, 1 for the first. */ pointers?: number[] }
export interface ChargeTemplate { id: string; name: string; program_id: string | null; program: string | null; lines: TemplateLine[]; active: boolean; shared: boolean }
export interface Favorite { id: string; kind: 'service' | 'diagnosis'; code: string; modifiers: string; label: string | null; shared: boolean }
export const useChargeTemplates = (all = false, enabled = true) => useQuery({ queryKey: ['billing', 'charge-templates', all], enabled, queryFn: () => act<{ templates: ChargeTemplate[]; can_share: boolean }>('list_charge_templates', { all }) });
export const useFavorites = (enabled = true) => useQuery({ queryKey: ['billing', 'favorite-codes'], enabled, queryFn: () => act<{ codes: Favorite[]; can_share: boolean }>('list_favorite_codes', {}) });
/** What a template is found by: its name, its program and its codes. */
const findsBy = (t: ChargeTemplate) => [t.name, t.program, ...t.lines.map(lineWords)].filter(Boolean).join(' ').toLowerCase();
const POINTERS = ['A', 'B', 'C', 'D'].map((label, i) => ({ value: i + 1, label }));
export const lineWords = (l: TemplateLine) => [l.service_code, ...l.modifiers].join(' ');

export function FavoriteStar({ kind, code, modifiers = '', label, on }: { kind: Favorite['kind']; code: string; modifiers?: string; label?: string; on: boolean }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const toggle = () => void act('set_favorite_code', { kind, code, modifiers, on: !on, ...(label ? { label } : {}) }).then(() => client.invalidateQueries({ queryKey: ['billing', 'favorite-codes'] }), (e: unknown) => message.error(errorText(e)));
  return <Button type="text" size="small" className="bl-star" icon={<Icon name="star" on={on} />} aria-label={on ? `Remove ${code} from favorites` : `Add ${code} to favorites`} onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); toggle(); }} />;
}

export function SetupChargeTemplates() {
  const { data, isLoading, error, refetch } = useChargeTemplates(true); const [editing, setEditing] = useState<ChargeTemplate | 'new' | null>(null); const [find, setFind] = useState(''); const wanted = find.trim().toLowerCase(); const all = data?.templates ?? []; const shown = all.filter((t) => findsBy(t).includes(wanted));
  return (
    <SetupPage title="Charge templates" actions={<Button type="primary" onClick={() => setEditing('new')}>Add template</Button>}>
      {error ? <LoadError error={error} onRetry={() => void refetch()} title="Could not load charge templates" /> : <>
        {all.length > 5 && <div className="ss-list-toolbar"><Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder="Name, code or program" aria-label="Find a template" value={find} onChange={(e) => setFind(e.target.value)} /></div>}
        <DataTable<ChargeTemplate> rowKey="id" loading={isLoading} dataSource={shown} opens={{ run: (t) => setEditing(t) }} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Services', 'Program', 'Used by']} locale={{ emptyText: wanted ? <Nothing title="No templates match" /> : <Nothing title="No charge templates">A template adds services that are often charged together.</Nothing> }} columns={[
          { title: 'Template', key: 'n', render: (_, t) => <span className="bl-row"><b>{t.name}</b>{!t.active && <Status tone="none">Off</Status>}</span> }, { title: 'Services', key: 's', render: (_, t) => <span className="bl-needs bl-code">{t.lines.map(lineWords).join(', ')}</span> }, { title: 'Program', key: 'p', render: (_, t) => t.program ?? <None>Any</None> }, { title: 'Used by', key: 'u', render: (_, t) => (t.shared ? 'All staff' : 'Only you') },
        ]} />
      </>}
      {editing && <TemplatePanel template={editing === 'new' ? null : editing} canShare={Boolean(data?.can_share)} onClose={() => setEditing(null)} />}
    </SetupPage>
  );
}

interface TemplateValues { name: string; program_id?: string | null; shared?: boolean; active?: boolean; lines: Array<{ service_code: string; modifiers?: string; units?: number | null; place_of_service?: string | null; telehealth?: boolean; pointers?: number[] }> }
function TemplatePanel({ template, canShare, onClose }: { template: ChargeTemplate | null; canShare: boolean; onClose: () => void }) {
  const { modal } = App.useApp(); const done = useDone(); const locked = Boolean(template?.shared && !canShare);
  const remove = () => modal.confirm({ title: `Delete ${template!.name}?`, content: 'Charges made from it stay.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await done(act('delete_charge_template', { template_id: template!.id }), 'Template deleted'); onClose(); } });
  return (
    <PanelForm<TemplateValues> wide title={template ? 'Change template' : 'Add template'} ok="Save template" disabled={locked} extra={template && !locked ? <Button type="text" danger onClick={remove}>Delete</Button> : undefined} onClose={onClose}
      initial={template ? { ...template, lines: template.lines.map((l) => ({ ...l, modifiers: l.modifiers.join(' ') })) } : { active: true, lines: [{ service_code: '' }] }}
      onSave={(v) => done(act('save_charge_template', { ...(template ? { template_id: template.id } : {}), name: v.name, program_id: v.program_id ?? null, shared: v.shared ?? template?.shared ?? false, active: v.active !== false, lines: v.lines.map((l) => ({ service_code: l.service_code.trim().toUpperCase(), modifiers: (l.modifiers ?? '').toUpperCase().split(/[\s,]+/).filter(Boolean), units: l.units ?? null, place_of_service: l.place_of_service ?? null, telehealth: l.telehealth === true, pointers: l.pointers ?? [] })) }), 'Template saved')}>
      {locked && <Notice of={[{ tone: 'info', title: 'This template is shared', why: 'Maintained by users who can change billing setup.' }]} />}
      <div className="bl-form-row"><Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={120} disabled={locked} /></Form.Item><Form.Item name="program_id" label="Program"><LookupInput object="program" initialLabel={template?.program ?? undefined} disabled={locked} /></Form.Item></div>
      <h3>Services</h3>
      <Form.List name="lines">{(fields, { add, remove: drop }) => (
        <div className="bl-tpl-lines">
          {fields.map((f, i) => (
            <fieldset key={f.key} className="bl-tpl-line" aria-label={`Service ${i + 1}`} disabled={locked}>
              <Form.Item name={[f.name, 'service_code']} label="Code" rules={[required('Code'), { pattern: /^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/, message: 'Enter 5 characters, such as H0004.' }]}><Input maxLength={5} className="bl-code" /></Form.Item>
              <Form.Item name={[f.name, 'modifiers']} label="Modifiers" rules={[{ pattern: /^\s*([A-Za-z0-9]{2}[\s,]*){0,4}$/, message: 'Enter up to 4 modifiers.' }]}><Input className="bl-code" placeholder="U1 GQ" /></Form.Item>
              <Form.Item name={[f.name, 'units']} label="Units"><InputNumber min={0} max={999} className="ss-full" /></Form.Item>
              <Form.Item name={[f.name, 'place_of_service']} label="Place of service"><PicklistInput picklist="place_of_service" disabled={locked} /></Form.Item>
              <Form.Item name={[f.name, 'pointers']} label="Diagnoses"><Select mode="multiple" allowClear placeholder="All" options={POINTERS} disabled={locked} /></Form.Item>
              <Form.Item name={[f.name, 'telehealth']} valuePropName="checked"><Checkbox>Telehealth</Checkbox></Form.Item>
              {fields.length > 1 && !locked && <Button type="text" icon={<Icon name="close" />} aria-label={`Remove service ${i + 1}`} onClick={() => drop(f.name)} />}
            </fieldset>
          ))}
          {!locked && fields.length < 50 && <Button icon={<Icon name="plus" />} onClick={() => add({})}>Add service</Button>}
        </div>)}
      </Form.List>
      {canShare && <Form.Item name="shared" valuePropName="checked"><Checkbox>All staff can use it</Checkbox></Form.Item>}
      {template && <Form.Item name="active" valuePropName="checked"><Checkbox disabled={locked}>Offered when a charge is added</Checkbox></Form.Item>}
    </PanelForm>
  );
}

/** In the Add charge form: fills one service, or takes several at once. */
export function TemplatePicker({ value, onPick }: { value: string | null; onPick: (t: ChargeTemplate | null) => void }) {
  const { data } = useChargeTemplates(); if (!data?.templates.length) return null;
  return <Form.Item label="Template"><Select allowClear showSearch={{ filterOption: (typed, o) => { const t = data.templates.find((x) => x.id === o?.value); return Boolean(t && findsBy(t).includes(typed.trim().toLowerCase())); } }} value={value ?? undefined} onChange={(id?: string) => onPick(data.templates.find((t) => t.id === id) ?? null)} options={data.templates.map((t) => ({ value: t.id, label: t.name }))} aria-label="Template" /></Form.Item>;
}
