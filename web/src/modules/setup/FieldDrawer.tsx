// One field, added or changed. Precedent: Salesforce Setup, “New custom field” and “Edit field”, in one panel instead of a wizard: what it is, how its value
// comes about, what is checked, and who sees it.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { FieldDef, ObjectDef, PicklistOption, RecordRow } from '../../lib/types';
import { FieldValue } from '../../platform/FieldValue';
import { Choose, searchBox } from '../../ui/Choose';
import { Fold, Folds, Notice } from '../../ui/Page';
import { answersOf, DATES, FORMULA_TYPES, linesOf, LISTS, NUMBERS, OWN_TYPES, PLACE, plainType, settingsOf, SPECIAL, TOTAL_TYPES, TYPE_LABEL, typeWords, type Answers, type FieldsData, type SetupField } from './field-model';

const need = (label: string) => [{ required: true, message: `${label} is required.` }];
const OPS = [['count', 'Number of records'], ['sum', 'Sum'], ['avg', 'Average'], ['min', 'Lowest or earliest'], ['max', 'Highest or latest']] as const;

export function FieldDrawer({ data, field, start, onClose, onSaved }: { data: FieldsData; field: SetupField | null; /** What is known of a new field already, such as the column of a file it is for. */ start?: Partial<Answers>; onClose: () => void; /** `key` names the field that was added. */ onSaved: (key?: string) => Promise<unknown> }) {
  const first = { ...answersOf(field), ...(field ? {} : start) };
  const { meta, refresh } = useMeta(); const { message, modal } = App.useApp(); const [form] = Form.useForm<Answers>(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const a = (Form.useWatch((v: Answers) => v, { form, preserve: true }) ?? first) as Answers; const own = !field || field.custom; const asked = a.type ?? field?.type ?? 'text'; const type = SPECIAL[asked]?.type ?? asked; const special = SPECIAL[asked]?.display ?? (['address', 'file', 'masked'].includes(a.display ?? '') ? a.display : undefined); const covered = special === 'masked' || Boolean(a.kind); const typed = (a.how ?? 'typed') === 'typed'; const object = meta.objects.find((o) => o.key === data.object.key);
  const newList = !field && LISTS.includes(type) && a.list !== 'shared'; const options: PicklistOption[] = newList ? linesOf(a.values).map((label) => ({ value: label, label })) : (meta.picklists.find((p) => p.key === (a.picklist ?? field?.picklist))?.options ?? []).filter((o) => o.active !== false);
  const total = data.linked.find((l) => `${l.object}.${l.field}` === a.link); const others = data.fields.filter((f) => f.state === 'on' && f.key !== field?.key); const locked = Boolean(field && !own && field.set_by_product);
  const close = () => { if (!dirty) return onClose(); modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); };
  const save = async () => {
    let v: Answers; try { await form.validateFields(); v = plainType({ ...answersOf(field), ...form.getFieldsValue(true) } as Answers); } catch (e) { const first = (e as { errorFields?: Array<{ name: Array<string | number> }> }).errorFields?.[0]; if (first) form.scrollToField(first.name as never, { block: 'center' }); return; }
    setBusy(true); setProblem(null); let made: string | undefined;
    try {
      const settings = settingsOf(v, field); const place = { object: data.object.key, label: v.label.trim(), settings };
      if (field) await act('change_record_field', { ...place, key: field.key, ...(own ? { section: v.section ?? null } : {}), shown: field.shown, version: field.version });
      else { const r = await act<{ key: string; numbered: number }>('add_record_field', { ...place, type: v.type, section: v.section ?? null, ...(newList ? { values: linesOf(v.values) } : {}), number_existing: Boolean(v.number_existing) }); made = r.key; if (r.numbered) message.info(`${r.numbered} ${r.numbered === 1 ? 'record' : 'records'} numbered`); }
      await Promise.all([refresh(), onSaved(made)]); message.success(field ? 'Field saved' : 'Field added'); onClose();
    } catch (e) {
      const known = e instanceof ApiError ? e.fields.map((f) => ({ name: PLACE[f.path] ?? f.path.split('.')[0]!, message: f.message })).filter((f) => form.getFieldInstance(f.name as never) !== undefined || f.name === 'formula') : [];
      if (known.length) { form.setFields(known.map((f) => ({ name: f.name as never, errors: [f.message] }))); form.scrollToField(known[0]!.name as never, { block: 'center' }); } else setProblem(e instanceof Error ? e.message : 'Could not save.');
    } finally { setBusy(false); }
  };
  return (
    <Drawer open size={640} className="ss-form-drawer" title={field ? field.label : `New field on ${data.object.plural.toLowerCase()}`} onClose={close} footer={<Space className="l-end ss-full"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>{field ? 'Save' : 'Add field'}</Button></Space>}>
      <Notice of={[problem && { tone: 'bad', title: problem }, field?.problem && { tone: 'bad', title: 'This field has an error', why: field.problem }]} />
      <Form form={form} layout="vertical" initialValues={first} onValuesChange={(c: Partial<Answers>) => {
        setDirty(true); if (c.type) { form.setFieldsValue({ default: undefined, of: undefined, display: undefined, kind: undefined }); if (!FORMULA_TYPES.includes(c.type) || (form.getFieldValue('how') === 'total' && !TOTAL_TYPES.includes(c.type))) form.setFieldValue('how', 'typed'); } if (c.how === 'total' && !TOTAL_TYPES.includes(type)) form.setFieldValue('type', 'number'); if (c.parent !== undefined) form.setFieldValue('map', {}); if ('when' in c) form.setFieldValue('whenIn', []); if (c.link) form.setFieldValue('of', undefined);
      }}>
        <Form.Item name="label" label="Label" rules={[{ required: true, whitespace: true, message: 'Label is required.' }]}><Input maxLength={80} autoFocus={!field} /></Form.Item>
        {field ? <Form.Item label="Type" className="fs-fixed"><span className="fs-plain">{typeWords(field)}{a.how === 'formula' ? ', formula' : a.how === 'total' ? ', total' : ''}</span></Form.Item>
          : <Form.Item name="type" label="Type" rules={need('Type')}><Select showSearch={{ optionFilterProp: 'label' }} options={[...OWN_TYPES.map((t) => ({ value: t as string, label: TYPE_LABEL[t] })), ...Object.entries(SPECIAL).map(([value, x]) => ({ value, label: x.label }))].sort((x, y) => (x.label ?? '').localeCompare(y.label ?? ''))} /></Form.Item>}
        {!field && FORMULA_TYPES.includes(asked) && <Form.Item name="how" label="Value"><Choose options={[{ value: 'typed', label: 'Entered by staff' }, { value: 'formula', label: 'Formula' }, ...(TOTAL_TYPES.includes(type) && data.linked.length ? [{ value: 'total', label: 'Total of linked records' }] : [])]} /></Form.Item>}
        {own && a.how === 'formula' && <FormulaPart data={data} object={object} type={type} field={field} settings={() => settingsOf({ ...answersOf(field), ...form.getFieldsValue(true) } as Answers, field)} />}
        {own && a.how === 'total' && <>
          <Form.Item name="link" label="Records" rules={need('Records')}><Select showSearch={searchBox(data.linked.length)} options={data.linked.map((l) => ({ value: `${l.object}.${l.field}`, label: `${l.label} (${l.by})` }))} /></Form.Item>
          <div className="fs-two"><Form.Item name="op" label="Show" rules={need('Show')}><Select options={OPS.map(([value, label]) => ({ value, label }))} /></Form.Item>
            {a.op !== 'count' && <Form.Item name="of" label="Of" rules={need('Of')}><Select disabled={!total} options={(total?.numbers ?? []).filter((n) => a.op !== 'sum' && a.op !== 'avg' ? true : NUMBERS.includes(n.type)).map((n) => ({ value: n.key, label: n.label }))} /></Form.Item>}</div>
        </>}
        {LISTS.includes(type) && own && (field ? <Form.Item label="Values" className="fs-fixed"><Link to={`/setup/lists/${encodeURIComponent(field.picklist ?? '')}`}>{options.length ? options.slice(0, 6).map((o) => o.label).join(', ') + (options.length > 6 ? `, and ${options.length - 6} more` : '') : 'No values'}</Link></Form.Item> : <>
          <Form.Item name="list" label="Picklist"><Choose options={[{ value: 'new', label: 'New picklist' }, { value: 'shared', label: 'Existing picklist' }]} /></Form.Item>
          {newList ? <Form.Item name="values" label="Values" extra="One value per line" rules={need('Values')}><Input.TextArea autoSize={{ minRows: 4, maxRows: 12 }} /></Form.Item>
            : <Form.Item name="picklist" label="Use picklist" rules={need('Picklist')}><Select showSearch={{ optionFilterProp: 'label' }} options={meta.picklists.filter((p) => !p.key.startsWith('custom.')).map((p) => ({ value: p.key, label: p.label }))} /></Form.Item>}
        </>)}
        {type === 'lookup' && special !== 'file' && own && <Form.Item name="ref" label="Linked to" rules={need('Linked to')}><Select disabled={Boolean(field)} showSearch={{ optionFilterProp: 'label' }} options={meta.objects.map((o) => ({ value: o.key, label: o.plural }))} /></Form.Item>}
        {type === 'autonumber' && own && <><div className="fs-two"><Form.Item name="prefix" label="Starts with"><Input maxLength={12} placeholder="REF-" /></Form.Item><Form.Item name="digits" label="Digits"><InputNumber min={1} max={10} className="ss-full" /></Form.Item></div>
          {!field && <Form.Item name="number_existing" valuePropName="checked"><Checkbox>Number existing records, oldest first</Checkbox></Form.Item>}</>}
        {!field && <Form.Item name="section" label="Section"><Select allowClear placeholder="Additional information" showSearch={searchBox(data.sections.length)} options={data.sections.map((s) => ({ value: s.key, label: s.label }))} /></Form.Item>}
        <Form.Item name="help" label="Help text"><Input.TextArea maxLength={300} autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item>
        {typed && type !== 'autonumber' && !locked && <>
          <Form.Item name="required" valuePropName="checked"><Checkbox disabled={field?.always_required}>Required{field?.always_required ? ' by the product' : ''}</Checkbox></Form.Item>
          {(data.object.key === 'member' || data.object.key === 'referral') && <Form.Item name="quickAdd" valuePropName="checked"><Checkbox>Show on quick add</Checkbox></Form.Item>}
          <Form.Item name="offFilters" valuePropName="checked"><Checkbox>Hide from filters</Checkbox></Form.Item>
          {own && !covered && ['text', 'number', 'email', 'phone', 'url', 'date'].includes(type) && <Form.Item name="unique" valuePropName="checked"><Checkbox>Require unique values</Checkbox></Form.Item>}
          {own && special !== 'address' && special !== 'file' && <Limits type={type} masked={special === 'masked'} form={a.pattern} display={a.display} dates={others.filter((f) => DATES.includes(f.type)).map((f) => ({ value: f.key, label: f.label }))} />}
          {own && <Form.Item name="kind" label="Protected data type" extra="The value is masked. An approved person enters a reason to view it."><Select allowClear placeholder="None" showSearch={searchBox(data.kinds.length)} options={data.kinds} /></Form.Item>}
          {!covered && !special && type !== 'richtext' && <DefaultPart type={type} display={a.display} options={options} />}
          {!covered && !special && type !== 'richtext' && !['boolean', 'date', 'datetime', 'time', 'lookup', 'user', 'tags', ...LISTS].includes(type) && !['rating', 'duration'].includes(a.display ?? '') && <Form.Item name="placeholder" label="Placeholder text"><Input maxLength={120} /></Form.Item>}
          {LISTS.includes(type) && !covered && options.length > 0 && <Dependent others={others} parent={a.parent} options={options} />}
        </>}
        {own && a.how !== 'typed' && NUMBERS.includes(type) && a.how === 'formula' && <Form.Item name="decimals" label="Decimals"><InputNumber min={0} max={6} /></Form.Item>}
        {own && <ShownFor others={others} when={a.when} />}
        <Access own={own} covered={covered} open={field?.must_show ?? (field?.in_name ? 'It names the record.' : field?.always_required ? 'The product needs it on every record.' : null)} roles={data.roles} access={a.access} sensitive={a.sensitive} worked={Boolean(a.how !== 'typed' || type === 'autonumber' || field?.set_by_product)} plural={data.object.plural.toLowerCase()} />
      </Form>
    </Drawer>
  );
}

function Limits({ type, display, dates, masked, form }: { masked?: boolean; /** The form of the value, when one is asked for. */ form?: string; type: string; display?: string; dates: Array<{ value: string; label: string }> }) {
  if (masked) return <Form.Item name="maxLength" label="Maximum length"><InputNumber min={1} max={255} /></Form.Item>;
  if (type === 'text') return <><div className="fs-two"><Form.Item name="maxLength" label="Maximum length"><InputNumber min={1} max={255} className="ss-full" /></Form.Item><Form.Item name="pattern" label="Format" extra="Use 9 for a digit, A for a letter, * for either"><Input maxLength={40} placeholder="AA-999" /></Form.Item></div>{form && <Form.Item name="patternMessage" label="Message when it does not fit"><Input maxLength={200} placeholder="Enter two letters, a dash and three digits." /></Form.Item>}</>;
  if (type === 'textarea') return <Form.Item name="maxLength" label="Maximum length"><InputNumber min={1} max={100000} /></Form.Item>;
  if (NUMBERS.includes(type)) return <>
    {type === 'number' && <Form.Item name="display" label="Shown as"><Select allowClear placeholder="Number" options={[{ value: 'rating', label: 'Stars' }, { value: 'duration', label: 'Hours and minutes' }]} /></Form.Item>}
    {display === 'rating' ? <Form.Item name="max" label="Stars"><InputNumber min={2} max={10} placeholder="5" /></Form.Item> : <div className="fs-three"><Form.Item name="min" label={display === 'duration' ? 'Fewest minutes' : 'Lowest'}><InputNumber className="ss-full" /></Form.Item><Form.Item name="max" label={display === 'duration' ? 'Most minutes' : 'Highest'}><InputNumber className="ss-full" /></Form.Item>{display !== 'duration' && type !== 'currency' && <Form.Item name="decimals" label="Decimals"><InputNumber min={0} max={6} className="ss-full" /></Form.Item>}</div>}
  </>;
  if (DATES.includes(type)) return <div className="fs-two"><Form.Item name="dates" label="Allowed days"><Select allowClear placeholder="Any day" options={[{ value: 'not_future', label: 'Today or earlier' }, { value: 'not_past', label: 'Today or later' }]} /></Form.Item><Form.Item name="after" label="Not before"><Select allowClear placeholder="No limit" options={dates} showSearch={searchBox(dates.length)} /></Form.Item></div>;
  return null;
}
function DefaultPart({ type, display, options }: { type: string; display?: string; options: PicklistOption[] }) {
  const choices = options.map((o) => ({ value: o.value, label: o.label })); const one = (list: Array<{ value: string | boolean; label: string }>, multiple = false) => <Select allowClear placeholder="None" mode={multiple ? 'multiple' : undefined} options={list as Array<{ value: string; label: string }>} showSearch={searchBox(list.length)} />;
  const input = type === 'boolean' ? one([{ value: true, label: 'Yes' }, { value: false, label: 'No' }]) : type === 'date' ? one([{ value: '$today', label: 'Today' }]) : type === 'datetime' ? one([{ value: '$now', label: 'Now' }]) : type === 'user' ? one([{ value: '$me', label: 'The person who adds the record' }]) : LISTS.includes(type) ? one(choices, type === 'multipicklist')
    : NUMBERS.includes(type) ? <InputNumber placeholder="None" suffix={display === 'duration' ? 'min' : undefined} /> : ['text', 'textarea', 'email', 'phone', 'url'].includes(type) ? <Input placeholder="None" maxLength={255} /> : null;
  return input && <Form.Item name="default" label="Default">{input}</Form.Item>;
}
/** Which values go with each answer of another field: one line per answer. */
function Dependent({ others, parent, options }: { others: SetupField[]; parent?: string; options: PicklistOption[] }) {
  const { meta } = useMeta(); const parents = others.filter((f) => ['picklist', 'boolean'].includes(f.type) && !f.settings.formula); const p = parents.find((f) => f.key === parent); if (!parents.length) return null;
  const answers = !p ? [] : p.type === 'boolean' ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] : (meta.picklists.find((x) => x.key === p.picklist)?.options ?? []).filter((o) => o.active !== false);
  return <><Form.Item name="parent" label="Depends on"><Select allowClear placeholder="No other field" showSearch={searchBox(parents.length)} options={parents.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
    {p && <div className="fs-map ss-gap-bottom" role="group" aria-label={`Values for each answer of ${p.label}`}><div className="fs-map-head"><span>{p.label}</span><span>Values offered</span></div>{answers.map((o) => <Form.Item key={o.value} name={['map', o.value]} label={o.label}><Select mode="multiple" allowClear placeholder="None" options={options.map((x) => ({ value: x.value, label: x.label }))} optionFilterProp="label" /></Form.Item>)}</div>}</>;
}
/** A field that only some records have: those of one program, or with one answer. */
function ShownFor({ others, when }: { others: SetupField[]; when?: string }) {
  const { meta } = useMeta(); const parents = others.filter((f) => !f.settings.formula && !f.settings.rollup && (['picklist', 'boolean'].includes(f.type) || (f.type === 'lookup' && f.ref === 'program'))); const p = parents.find((f) => f.key === when);
  const programs = useQuery({ queryKey: ['program-names'], enabled: p?.type === 'lookup', queryFn: () => act<{ programs: Array<{ id: string; name: string }> }>('list_program_names') }); if (!parents.length) return null;
  const answers: Array<{ value: string | boolean; label: string }> = !p ? [] : p.type === 'boolean' ? [{ value: true, label: 'Yes' }, { value: false, label: 'No' }] : p.type === 'lookup' ? (programs.data?.programs ?? []).map((x) => ({ value: x.id, label: x.name })) : (meta.picklists.find((x) => x.key === p.picklist)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  return <div className="fs-two"><Form.Item name="when" label="Show only for"><Select allowClear placeholder="Every record" showSearch={searchBox(parents.length)} options={parents.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
    {p && <Form.Item name="whenIn" label={p.label} rules={need(p.label)}><Select mode="multiple" loading={programs.isLoading} optionFilterProp="label" options={answers as Array<{ value: string; label: string }>} /></Form.Item>}</div>;
}
const ACCESS = [{ value: 'edit', label: 'Can edit' }, { value: 'read', label: 'Can view' }, { value: 'hidden', label: 'Hidden' }];
/** `worked`: nobody types into the field, so viewing is the most anybody can do. */
function Access({ own, covered, open, roles, access, sensitive, worked, plural }: { own: boolean; covered: boolean; /** Why nobody can lose it. */ open: string | null; roles: FieldsData['roles']; access?: Record<string, string>; sensitive?: boolean; worked: boolean; plural: string }) {
  const most = (r: FieldsData['roles'][number]) => (r.most === 'edit' && worked ? 'read' : r.most);
  const n = (k: string) => Object.values(access ?? {}).filter((v) => v === k).length; const words = [(sensitive || covered) && 'Sensitive', n('hidden') && `Hidden from ${n('hidden')} ${n('hidden') === 1 ? 'role' : 'roles'}`, n('read') && `View only for ${n('read')}`].filter(Boolean).join(', ') || 'Every role';
  return <Folds><Fold title="Access by role" summary={words}>
    {own && !covered && <Form.Item name="sensitive" valuePropName="checked"><Checkbox>Sensitive: only roles with sensitive access see the value</Checkbox></Form.Item>}
    <div className="fs-roles">{roles.map((r) => (most(r) === 'none' ? <Form.Item key={r.key} label={r.name}><span className="fs-none">Cannot open {plural}</span></Form.Item>
      : <Form.Item key={r.key} name={['access', r.key]} label={r.name} normalize={(v: string) => (v === most(r) ? undefined : v)} getValueProps={(v: unknown) => ({ value: v && !(v === 'read' && most(r) === 'read') ? v : most(r) })}><Select options={ACCESS.filter((x) => (x.value !== 'edit' || most(r) === 'edit') && (x.value !== 'hidden' || !open))} /></Form.Item>))}</div>
    <Typography.Text type="secondary">{open ? `Every role that opens ${plural} sees this field. ${open}` : 'Administrators can always edit. A hidden field is also left out of lists, search, reports, exports, and the assistant. A person with several roles keeps the widest access.'}</Typography.Text>
  </Fold></Folds>;
}

interface Tried { rows: Array<{ id: string; name: string; value: unknown; empty: string[] }> }
function FormulaPart({ data, object, type, field, settings }: { data: FieldsData; object?: ObjectDef; type: string; field: SetupField | null; settings: () => Record<string, unknown> }) {
  const { meta } = useMeta(); const form = Form.useFormInstance<Answers>(); const at = useRef<[number, number]>([0, 0]); const [tried, setTried] = useState<Tried | null>(null); const [busy, setBusy] = useState(false); const text = Form.useWatch('formula', form);
  const functions = useQuery({ queryKey: ['formula-functions'], queryFn: () => act<{ functions: Array<{ name: string; help: string }> }>('list_formula_functions'), staleTime: Infinity }); useEffect(() => { setTried(null); }, [text, type]);
  const put = (words: string) => { const now = form.getFieldValue('formula') ?? ''; const [from, to] = at.current; const next = now.slice(0, from) + words + now.slice(to); form.setFieldValue('formula', next); form.setFields([{ name: 'formula', errors: [] }]); const end = from + words.length - (words.endsWith('()') ? 1 : 0); at.current = [end, end]; window.setTimeout(() => { const el = document.querySelector<HTMLTextAreaElement>('.fs-formula textarea'); el?.focus(); el?.setSelectionRange(end, end); }, 60); };
  const mine = data.fields.filter((f) => f.state === 'on' && f.key !== field?.key && !['tags', 'richtext'].includes(f.type)); const links = (object?.fields ?? []).filter((f) => f.type === 'lookup' && f.ref && !f.listOf);
  const fields = [{ label: data.object.label, options: mine.map((f) => ({ value: `[${f.label}]`, label: f.label })) }, ...links.map((l) => ({ label: l.label, options: (meta.objects.find((o) => o.key === l.ref)?.fields ?? []).filter((f) => !['json', 'tags', 'richtext'].includes(f.type)).map((f) => ({ value: `[${l.label} > ${f.label}]`, label: `${l.label} > ${f.label}` })) }))];
  const test = async () => { setBusy(true); setTried(null); try { setTried(await act<Tried>('try_formula', { object: data.object.key, key: field?.key ?? null, type, settings: settings() })); } catch (e) { form.setFields([{ name: 'formula', errors: [e instanceof Error ? e.message : 'The formula could not be tested.'] }]); } finally { setBusy(false); } };
  return <div className="fs-formula">
    <Form.Item name="formula" label="Formula" rules={need('Formula')}><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} spellCheck={false} placeholder="[Beds] - [Used beds]" onSelect={(e) => { const t = e.target as HTMLTextAreaElement; at.current = [t.selectionStart, t.selectionEnd]; }} /></Form.Item>
    <div className="fs-insert"><Select aria-label="Insert field" placeholder="Insert field" value={null} showSearch={{ optionFilterProp: 'label' }} popupMatchSelectWidth={320} options={fields} onChange={(v: string | null) => v && put(v)} /><Select aria-label="Insert function" placeholder="Insert function" value={null} showSearch={{ filterOption: (q, o) => `${o?.value} ${(o as { help?: string }).help}`.toLowerCase().includes(q.toLowerCase()) }} popupMatchSelectWidth={320} options={(functions.data?.functions ?? []).map((f) => ({ value: f.name, label: <span className="fs-fn"><b>{f.name}</b><small>{f.help}</small></span>, help: f.help }))} onChange={(v: string | null) => v && put(`${v}()`)} /><Button loading={busy} disabled={!text?.trim()} onClick={() => void test()}>Test</Button></div>
    {tried && (tried.rows.length ? <dl className="fs-tried">{tried.rows.map((r) => <div key={r.id}><dt>{r.name}</dt><dd>{r.empty.length > 0 ? <span className="fs-none">{r.empty.length > 1 ? `${r.empty.slice(0, -1).join(', ')} and ${r.empty.at(-1)}` : r.empty[0]} {r.empty.length === 1 ? 'is' : 'are'} empty</span> : r.value === null ? <span className="fs-none">No result</span> : <FieldValue field={{ key: 'value', label: 'Result', type } as FieldDef} record={{ id: r.id, value: r.value } as unknown as RecordRow} />}</dd></div>)}</dl> : <Typography.Paragraph type="secondary">The formula works. There are no {data.object.plural.toLowerCase()} to preview it on.</Typography.Paragraph>)}
  </div>;
}
