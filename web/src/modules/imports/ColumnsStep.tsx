// Matching the columns of the file to fields: the field, how dates are written, and what each word stands for.
// Precedents: Airtable CSV import and Flatfile (column beside its sample, words matched under the column they belong to).
import { useQuery } from '@tanstack/react-query';
import { formatNumber } from '../../lib/format';
import { Alert, Button, Checkbox, Input, Modal, Popconfirm, Radio, Select } from 'antd';
import { useState } from 'react';
import { searchBox } from '../../ui/Choose';
import { act } from '../cards/data';
import { ColumnTable } from './ColumnTable';
import { useMeta } from '../../lib/meta';
import { NewField, type NewFor } from './NewField';
import { useStep, type ColumnMap, type Mode, type View } from './data';

export function ColumnsStep({ view }: { view: View }) {
  const { batch: b, type, columns, options, problems } = view; const { step, busy, problem } = useStep(b.id); const { can } = useMeta(); const [adding, setAdding] = useState<NewFor | null>(null); const [naming, setNaming] = useState<string | null>(null);
  const saved = useQuery({ queryKey: ['import-mappings', b.object], queryFn: () => act<{ mappings: Array<{ id: string; name: string }> }>('list_import_mappings', { object: b.object }) });
  const set = (input: Record<string, unknown>) => step('set_import_columns', input);
  const change = (column: string, patch: Partial<ColumnMap>) => void set({ mapping: b.mapping.map((m) => (m.column === column ? (patch.field !== undefined && patch.field !== m.field ? { column, field: patch.field } : { ...m, ...patch }) : m)) });
  const fields = [...type.fields.map((f) => ({ value: f.key, label: f.label, type: f.type, required: Boolean(f.required && f.default === undefined) })), ...(b.mode === 'create' ? [] : type.matchFields.filter((m) => !type.fields.some((f) => f.key === m.key)).map((m) => ({ value: m.key, label: m.label, type: 'text', required: false })))];
  /* Required, and the file has no column for it: one value for the whole file. */
  const same = b.mode === 'update' ? [] : type.fields.filter((f) => f.required && f.picklist && options[f.key] && !b.mapping.some((m) => m.field === f.key));
  return (
    <>
      <div className="im-bar">
        {type.canUpdate && <Radio.Group optionType="button" value={b.mode} onChange={(e) => void set({ mode: e.target.value as Mode, ...(e.target.value === 'create' ? {} : { match_field: b.match_field ?? null }) })} options={[{ value: 'create', label: 'Add' }, { value: 'update', label: 'Update' }, { value: 'upsert', label: 'Add and update' }]} />}
        {b.mode !== 'create' && <label className="im-inline">Match by <Select className="im-match" placeholder="Select" value={b.match_field ?? undefined} onChange={(v) => void set({ match_field: v })} options={type.matchFields.map((m) => ({ value: m.key, label: m.label }))} /></label>}
        <span className="ss-toolbar-spacer" />
        {Boolean(saved.data?.mappings.length) && <Select className="im-match" placeholder="Saved mappings" aria-label="Saved mappings" value={null} onChange={(v) => void set({ use_mapping: v })} options={saved.data!.mappings.map((m) => ({ value: m.id, label: m.name }))} />}
        <Button data-saves onClick={() => setNaming('')}>Save mapping</Button>
      </div>
      {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
      <ColumnTable rows={b.row_count} busy={busy === 'set_import_columns'} options={options} fields={fields} onChange={change} onNew={can('setup.customize') ? setAdding : undefined} columns={columns.map((c) => ({ column: c.column, ...c.profile, map: c.map[0] ?? null, words: c.words, ask_date_order: c.ask_date_order || (c.mixed_dates && !c.map[0]?.date_order) }))} />
      {adding && <NewField object={b.object} from={adding} onClose={() => setAdding(null)} onAdded={(key) => set({ mapping: b.mapping.map((m) => (m.column === adding.column ? { column: m.column, field: key } : m)) })} />}
      {same.length > 0 && <div className="im-same">{same.map((f) => <label key={f.key} className="im-inline">{f.label} of every row <Select className="im-match" aria-label={`${f.label} of every row`} placeholder="Select" allowClear value={b.options.same?.[f.key]} showSearch={searchBox(options[f.key]!.length)} options={options[f.key]} onChange={(v?: string) => { const next = { ...b.options.same }; if (v) next[f.key] = v; else delete next[f.key]; void set({ same: next }); }} /></label>)}</div>}
      <div className="im-options">
        <Checkbox checked={b.options.automations} onChange={(e) => void set({ automations: e.target.checked })}>Run workflows and automation rules</Checkbox>
        {b.object === 'calendar_event' && <Checkbox checked={b.options.notify} onChange={(e) => void set({ notify: e.target.checked })}>Send invitations and reminders for future appointments</Checkbox>}
      </div>
      <footer className="im-actions"><Popconfirm title="Cancel this import?" okText="Cancel import" cancelText="Keep" onConfirm={() => void step('control_import', { step: 'cancel' })}><Button>Cancel import</Button></Popconfirm><span className="im-missing">{problems[0]}</span><Button type="primary" disabled={problems.length > 0} loading={busy === 'check_import'} onClick={() => void step('check_import')}>Check {formatNumber(b.row_count)} rows</Button></footer>
      <Modal open={naming !== null} title="Save mapping" okText="Save" okButtonProps={{ disabled: !naming?.trim(), loading: busy === 'save_import_mapping' }} onCancel={() => setNaming(null)} onOk={async () => { if (await step('save_import_mapping', { name: naming })) { setNaming(null); void saved.refetch(); } }} width={400} destroyOnHidden><Input aria-label="Name" placeholder="Name" maxLength={80} value={naming ?? ''} onChange={(e) => setNaming(e.target.value)} /></Modal>
    </>
  );
}
