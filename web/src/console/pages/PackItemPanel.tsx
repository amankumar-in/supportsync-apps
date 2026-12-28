// One item of a setup pack: its fields where it is a simple kind, else what it holds in words, and where it comes from. Precedent: the field panel of HubSpot's template editor.
import { Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Space, Switch } from 'antd';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Notice, Section } from '../../ui/Page';
import { useConsole } from '../api';
import { Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

export interface Source { kind: string; whose: string; document: string; edition: string; confirmed: boolean; open: string | null }
export interface Item { id: string; key: string; label: string; lines: string[]; source: Source | null; belongs: string[]; data?: Record<string, unknown> }
interface Field { key: string; label: string; type: 'text' | 'area' | 'number' | 'yes_no' | 'date' | 'choice' | 'choices' | 'values'; required?: boolean; max?: number; from?: number; to?: number; choices?: Array<{ value: string; label: string; group?: string }>; start?: unknown; fixed?: boolean }
type Values = { data?: Record<string, unknown>; sourced?: boolean; source?: { kind: string; document: string; edition?: string; confirmed?: boolean } };

const need = (f: Field) => (f.required ? [{ required: true, message: `${f.label} is required.` }] : []);
const grouped = (list: NonNullable<Field['choices']>): Array<{ label: string; value?: string; options?: Array<{ value: string; label: string }> }> => { const groups = [...new Set(list.map((c) => c.group ?? ''))]; return groups.length < 2 ? list : groups.map((g) => ({ label: g, options: list.filter((c) => (c.group ?? '') === g) })); };
function ValueList() {
  return <Form.List name={['data', 'options']}>{(rows, { add, remove, move }, { errors }) => <div className="pc-values">
    {rows.map((r, n) => <div key={r.key} className="pc-value"><Form.Item name={[r.name, 'label']} rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input aria-label={`Value ${n + 1}`} maxLength={120} /></Form.Item><Form.Item name={[r.name, 'active']} valuePropName="checked" initialValue><Checkbox>Offered</Checkbox></Form.Item>
      <Button type="text" aria-label={`Move value ${n + 1} up`} disabled={!n} icon={<Icon name="up" />} onClick={() => move(n, n - 1)} /><Button type="text" aria-label={`Remove value ${n + 1}`} icon={<Icon name="close" />} onClick={() => remove(n)} /></div>)}
    <Form.ErrorList errors={errors} /><Button icon={<Icon name="plus" />} onClick={() => add({ active: true })}>Add value</Button></div>}</Form.List>;
}
function One({ f }: { f: Field }) {
  if (f.type === 'values') return <ValueList />; const name = ['data', f.key]; const list = f.choices ?? [];
  if (f.type === 'yes_no') return <Form.Item name={name} label={f.label} valuePropName="checked"><Switch /></Form.Item>;
  return <Form.Item name={name} label={f.label} rules={need(f)}>{f.type === 'area' ? <Input.TextArea autoSize={{ minRows: 3, maxRows: 14 }} maxLength={f.max} /> : f.type === 'number' ? <InputNumber className="ss-full" min={f.from} max={f.to} /> : f.type === 'date' ? <DayInput /> : f.type === 'choice' ? (f.required && list.length <= 4 ? <Choose options={list} /> : <Select allowClear={!f.required} options={grouped(list) as Array<{ label: string; value?: string }>} showSearch={searchBox(list.length)} />) : f.type === 'choices' ? <Select mode="multiple" options={grouped(list) as Array<{ label: string; value?: string }>} showSearch={{ optionFilterProp: 'label' }} /> : <Input maxLength={f.max} />}</Form.Item>;
}

export function ItemPanel({ packId, rev, section, item, edits, saved, sources, onTake, onClose }: { packId: string; rev: number; section: { key: string; label: string; typed: boolean }; item: Item | null; edits: boolean; /** Whether a version of the pack is out already. */ saved: boolean; sources: Array<{ value: string; label: string }>; onTake: () => void; onClose: () => void }) {
  const [form] = Form.useForm<Values>(); const { save, busy, problem } = useSave(); const root = `/api/console/packs/${packId}/draft`; const typed = section.typed && edits; const watched = Form.useWatch([], { form, preserve: true }) as Values | undefined; const program = watched?.data?.program as string | undefined; const rule = watched?.data?.rule_key as string | undefined; const sourced = watched?.sourced;
  const q = useConsole<{ fields: Field[] }>(['packs', packId, 'fields', section.key, item?.key ?? '', item ? '' : rule ?? ''], `${root}/fields?section=${section.key}${item ? `&key=${encodeURIComponent(item.key)}` : rule ? `&rule=${encodeURIComponent(rule)}` : ''}`, { enabled: typed, placeholderData: (old) => old });
  const source = (v: Values) => (v.sourced && v.source ? { kind: v.source.kind, document: v.source.document, edition: v.source.edition ?? '', confirmed: v.source.confirmed ?? false } : null);
  const submit = async (v: Values) => { const r = typed ? await save(`${root}/item`, 'PUT', { rev, section: section.key, key: item?.key ?? null, data: v.data ?? {}, source: source(v) }, 'Saved in the draft') : await save(`${root}/source`, 'POST', { rev, section: section.key, key: item!.key, source: source(v) }, 'Saved in the draft'); if (r) onClose(); };
  const remove = async () => { if (await save(`${root}/remove`, 'POST', { rev, items: [{ section: section.key, key: item!.key }] }, 'Removed from the draft')) onClose(); };
  const named = item?.data?.name ?? item?.data?.title; const now = watched?.data?.name ?? watched?.data?.title; const renamed = saved && !['roles', 'picklists'].includes(section.key) && typeof named === 'string' && typeof now === 'string' && now.trim() !== named;
  const start = (fields: Field[]): Values => ({ data: item?.data ?? Object.fromEntries(fields.filter((f) => f.start !== undefined).map((f) => [f.key, f.start])), sourced: Boolean(item?.source), source: item?.source ? { kind: item.source.kind, document: item.source.document, edition: item.source.edition === 'Edition not recorded' ? '' : item.source.edition, confirmed: item.source.confirmed } : { kind: 'supportsync', document: '', confirmed: false } });
  const body = (fields: Field[]) => <Form form={form} layout="vertical" initialValues={start(fields)} onFinish={(v) => void submit(v)} disabled={!edits}>
    {fields.filter((f) => !(f.fixed && item)).filter((f) => !(section.key === 'program_rules' && !item && !['program', 'rule_key'].includes(f.key) && !rule)).map((f) => <One key={`${f.key}:${f.type}`} f={f.key === 'rule_key' ? { ...f, choices: (f.choices ?? []).filter((c) => c.group === program).map(({ value, label }) => ({ value, label })) } : f} />)}
    {renamed && <Notice of={[{ tone: 'info', title: 'A new name makes a new item', why: 'Agencies keep the one with the old name beside it.' }]} />}
    <Form.Item name="sourced" valuePropName="checked"><Checkbox>It has a source</Checkbox></Form.Item>
    {sourced && <><Form.Item name={['source', 'kind']} label="Source" rules={[{ required: true, message: 'Source is required.' }]}><Choose options={sources} /></Form.Item><Form.Item name={['source', 'document']} label="Document" rules={[{ required: true, whitespace: true, message: 'Document is required.' }]}><Input maxLength={300} /></Form.Item><Form.Item name={['source', 'edition']} label="Edition"><Input maxLength={120} /></Form.Item><Form.Item name={['source', 'confirmed']} valuePropName="checked"><Checkbox>Confirmed against this edition</Checkbox></Form.Item></>}
  </Form>;
  return (
    <Drawer open size={640} title={item?.label ?? `New: ${section.label.toLowerCase()}`} onClose={onClose} footer={edits ? <Space wrap>{item && <Button danger loading={busy} onClick={() => void remove()}>Remove</Button>}<Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></Space> : undefined}>
      <Problem error={problem} />
      {item && (!typed || item.belongs.length > 0) && <Section title={section.label} extra={edits && !section.typed ? <Button onClick={onTake}>Take from another pack</Button> : undefined}>{(typed ? item.belongs : item.lines).map((l) => <p key={l}>{l}</p>)}</Section>}
      {typed ? <QueryState query={q}>{(d) => body(d.fields)}</QueryState> : edits ? body([]) : item?.source && <Section title="Source"><p>{[item.source.whose, item.source.document, item.source.edition].filter(Boolean).join(', ')}</p><p>{!item.source.confirmed ? 'Not confirmed' : item.source.document === 'SupportSync practice' ? 'Our own suggestion, not a rule' : 'Confirmed'}</p></Section>}
    </Drawer>
  );
}
