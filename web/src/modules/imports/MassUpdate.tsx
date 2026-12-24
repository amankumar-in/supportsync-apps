// New values for every record of a filtered list. Nothing changes here: the records are checked first, and the next page says how many
// will change before anybody confirms. Precedents: Salesforce Mass Update Records, HubSpot bulk edit.
import { Alert, Button, Checkbox, Form, Modal, Select } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { FieldDef, ObjectDef } from '../../lib/types';
import { FieldInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { act } from '../cards/data';
import { errorText, importPath } from './data';
import '../../styles/imports.css';

interface Line { key?: string; value: unknown; clear: boolean }
const NOT_SET = ['autonumber', 'json']; const none = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
export function MassUpdate({ def, list, total, narrowed, onClose }: { def: ObjectDef; list: Record<string, unknown>; total: number; /** A filter or search stands on the list. */ narrowed: boolean; onClose: () => void }) {
  const navigate = useNavigate(); const [lines, setLines] = useState<Line[]>([{ value: null, clear: false }]); const [automations, setAutomations] = useState(true); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const fields = def.fields.filter((f) => !f.readOnly && !f.sensitive && !f.unique && !NOT_SET.includes(f.type)); const of = (key?: string): FieldDef | undefined => fields.find((f) => f.key === key); const set = (at: number, patch: Partial<Line>) => setLines(lines.map((l, i) => (i === at ? { ...l, ...patch } : l)));
  const many = `${total.toLocaleString('en-US')} ${(total === 1 ? def.label : def.plural).toLowerCase()}`; const ready = lines.length > 0 && lines.every((l) => l.key && (l.clear || !none(l.value)));
  const start = async () => {
    setBusy(true); setError(null);
    try { const r = await act<{ import_id: string }>('start_mass_update', { object: def.key, list, automations, set: Object.fromEntries(lines.map((l) => [l.key!, l.clear ? null : l.value])) }); onClose(); void navigate(importPath(r.import_id)); } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <Modal open title={`Update ${narrowed ? '' : 'all '}${many}`} okText="Review changes" okButtonProps={{ disabled: !ready, loading: busy }} onOk={() => void start()} onCancel={onClose} width={560} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form layout="vertical">
        {lines.map((l, i) => { const f = of(l.key); return (
          <div className="im-set" key={i}>
            <Form.Item label="Field" required><Select showSearch={searchBox(fields.length)} placeholder="Select" value={l.key} onChange={(key) => set(i, { key, value: null, clear: false })} options={fields.map((x) => ({ value: x.key, label: x.label, disabled: lines.some((o, k) => k !== i && o.key === x.key) }))} /></Form.Item>
            <Form.Item label="New value" required>{f && !l.clear ? <FieldInput field={f} value={l.value} onChange={(value) => set(i, { value })} /> : <Select disabled placeholder={l.clear ? 'Empty' : 'Select a field first'} />}{f && !f.required && <Checkbox className="im-clear" checked={l.clear} onChange={(e) => set(i, { clear: e.target.checked, value: null })}>Clear field</Checkbox>}</Form.Item>
            {lines.length > 1 && <Button type="text" className="im-set-drop" aria-label="Remove field" icon={<Icon name="close" />} onClick={() => setLines(lines.filter((_, k) => k !== i))} />}
          </div>); })}
        {lines.length < Math.min(10, fields.length) && <Form.Item><Button type="link" className="im-values" icon={<Icon name="plus" />} onClick={() => setLines([...lines, { value: null, clear: false }])}>Add field</Button></Form.Item>}
        <Checkbox checked={automations} onChange={(e) => setAutomations(e.target.checked)}>Run workflows and automation rules</Checkbox>
      </Form>
    </Modal>
  );
}
