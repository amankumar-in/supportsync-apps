// Charge templates and favorite codes: the setup tab, and the pieces the Add charge form uses.
import { MinusCircleOutlined, PlusOutlined, StarFilled, StarOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Switch, Tag } from 'antd';
import { useState } from 'react';
import { DataTable } from '../../platform/DataTable';
import { LookupInput, PicklistInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { errorText } from './shared';

export interface TemplateLine { service_code: string; modifiers: string[]; units: number | null; place_of_service: string | null; telehealth: boolean }
export interface ChargeTemplate { id: string; name: string; program_id: string | null; program: string | null; lines: TemplateLine[]; active: boolean; shared: boolean }
export interface Favorite { id: string; kind: 'service' | 'diagnosis'; code: string; modifiers: string; label: string | null; shared: boolean }
export const useChargeTemplates = (all = false, enabled = true) => useQuery({ queryKey: ['billing', 'charge-templates', all], enabled, queryFn: () => act<{ templates: ChargeTemplate[]; can_share: boolean }>('list_charge_templates', { all }) });
export const useFavorites = (enabled = true) => useQuery({ queryKey: ['billing', 'favorite-codes'], enabled, queryFn: () => act<{ codes: Favorite[]; can_share: boolean }>('list_favorite_codes', {}) });
export const lineWords = (l: TemplateLine) => [l.service_code, ...l.modifiers].join(' ');

export function FavoriteStar({ kind, code, modifiers = '', label, on }: { kind: Favorite['kind']; code: string; modifiers?: string; label?: string; on: boolean }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const toggle = () => void act('set_favorite_code', { kind, code, modifiers, on: !on, ...(label ? { label } : {}) }).then(() => client.invalidateQueries({ queryKey: ['billing', 'favorite-codes'] }), (e: unknown) => message.error(errorText(e)));
  return <Button type="text" size="small" className="bl-star" icon={on ? <StarFilled /> : <StarOutlined />} aria-label={on ? `Remove ${code} from favorites` : `Add ${code} to favorites`} onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); toggle(); }} />;
}

export function SetupChargeTemplates({ readOnly }: { readOnly: boolean }) {
  const { data, isLoading } = useChargeTemplates(true); const [editing, setEditing] = useState<ChargeTemplate | 'new' | null>(null);
  return (
    <>
      <div className="bl-row-spread ss-gap-bottom"><span />{!readOnly && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>New template</Button>}</div>
      <DataTable<ChargeTemplate> rowKey="id" loading={isLoading} dataSource={data?.templates ?? []} opens={readOnly ? null : { run: (t) => setEditing(t) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No charge templates' }} columns={[
        { title: 'Name', render: (_, t) => <strong>{t.name}</strong> }, { title: 'Services', render: (_, t) => <span className="bl-code">{t.lines.map(lineWords).join(', ')}</span> }, { title: 'Program', dataIndex: 'program' }, { title: 'Shared', render: (_, t) => (t.shared ? 'All staff' : 'Only you') }, { title: 'Status', render: (_, t) => (t.active ? <Tag color="green">Active</Tag> : <Tag>Off</Tag>) },
      ]} />
      {editing && <TemplateDialog template={editing === 'new' ? null : editing} canShare={Boolean(data?.can_share)} onClose={() => setEditing(null)} />}
    </>
  );
}

function TemplateDialog({ template, canShare, onClose }: { template: ChargeTemplate | null; canShare: boolean; onClose: () => void }) {
  const [form] = Form.useForm(); const { message, modal } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const locked = Boolean(template?.shared && !canShare); const done = () => { void client.invalidateQueries({ queryKey: ['billing', 'charge-templates'] }); onClose(); };
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { await act('save_charge_template', { ...(template ? { template_id: template.id } : {}), name: v.name, program_id: v.program_id ?? null, shared: v.shared === true, active: v.active !== false, lines: (v.lines as Array<{ service_code: string; modifiers?: string; units?: number | null; place_of_service?: string | null; telehealth?: boolean }>).map((l) => ({ service_code: l.service_code, modifiers: (l.modifiers ?? '').split(/[\s,]+/).filter(Boolean), units: l.units ?? null, place_of_service: l.place_of_service ?? null, telehealth: l.telehealth === true })) }); done(); }
    catch (e) { void message.error(errorText(e)); setBusy(false); }
  };
  const remove = () => modal.confirm({ title: `Delete ${template!.name}?`, content: 'Charges made from it stay.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await act('delete_charge_template', { template_id: template!.id }); done(); } });
  return (
    <Modal open title={template ? 'Edit charge template' : 'New charge template'} width={820} onCancel={onClose} destroyOnHidden footer={<div className="bl-row-spread">{template && !locked ? <Button danger type="text" onClick={remove}>Delete</Button> : <span />}<span><Button onClick={onClose}>Cancel</Button> {!locked && <Button type="primary" loading={busy} onClick={() => void save()}>Save</Button>}</span></div>}>
      <Form form={form} layout="vertical" requiredMark={false} disabled={locked} initialValues={template ? { ...template, lines: template.lines.map((l) => ({ ...l, modifiers: l.modifiers.join(' ') })) } : { active: true, lines: [{}] }}>
        <div className="bl-tpl-head"><Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} autoFocus /></Form.Item><Form.Item name="program_id" label="Program"><LookupInput object="program" /></Form.Item></div>
        <Form.List name="lines">{(fields, { add, remove: drop }) => (
          <div className="bl-tpl-lines">
            {fields.map((f) => (
              <div key={f.key} className="bl-tpl-line">
                <Form.Item name={[f.name, 'service_code']} label="Procedure code" rules={[{ required: true, message: 'Procedure code is required.' }, { pattern: /^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/, message: 'Enter a 5-character procedure code.' }]}><Input maxLength={5} className="bl-mono" /></Form.Item>
                <Form.Item name={[f.name, 'modifiers']} label="Modifiers" rules={[{ pattern: /^\s*([A-Za-z0-9]{2}[\s,]*){0,4}$/, message: 'Enter up to 4 modifiers.' }]}><Input className="bl-mono" placeholder="U1 GQ" /></Form.Item>
                <Form.Item name={[f.name, 'units']} label="Units"><InputNumber min={0} max={999} className="ss-full" /></Form.Item><Form.Item name={[f.name, 'place_of_service']} label="Place of service"><PicklistInput picklist="place_of_service" /></Form.Item>
                <Form.Item name={[f.name, 'telehealth']} label="Telehealth" valuePropName="checked"><Checkbox /></Form.Item>
                {fields.length > 1 && !locked && <Button type="text" icon={<MinusCircleOutlined />} aria-label="Remove service" onClick={() => drop(f.name)} />}
              </div>
            ))}
            {!locked && <Button icon={<PlusOutlined />} onClick={() => add({})}>Add service</Button>}
          </div>)}
        </Form.List>
        <div className="bl-tpl-foot">{canShare && <Form.Item name="shared" label="Shared with all staff" valuePropName="checked"><Switch /></Form.Item>}<Form.Item name="active" label="Active" valuePropName="checked"><Switch /></Form.Item></div>
      </Form>
    </Modal>
  );
}

/** In the Add charge form: fills one service, or takes several at once. */
export function TemplatePicker({ value, onPick }: { value: string | null; onPick: (t: ChargeTemplate | null) => void }) {
  const { data } = useChargeTemplates(); if (!data?.templates.length) return null;
  return <Form.Item label="Template"><Select allowClear showSearch={{ optionFilterProp: 'label' }} value={value ?? undefined} onChange={(id?: string) => onPick(data.templates.find((t) => t.id === id) ?? null)} options={data.templates.map((t) => ({ value: t.id, label: t.name }))} aria-label="Template" /></Form.Item>;
}
