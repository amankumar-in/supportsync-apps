// "New order" on a member's page (design/member-pages, new order): the kind of order, the tests with what is already known about each one, what it is for, where it goes, who orders it and how
// soon. Every other field stands behind "More". Precedent: athenahealth order entry (search or an order set, diagnoses, where it goes).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Radio, Select, Skeleton, Space } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { shortDay, type OrderRow } from './MemberOrders';
import { problem } from './parts';
import type { Item, Person } from './types';
import '../../styles/orders-member.css';

interface Orderable extends Item { id: string | null; type: string; fasting: boolean | null; questions: string | null; due_days: number | null }
interface Data { prescribers: Person[]; items: Orderable[]; sets: Array<{ id: string; name: string; type: string; item_ids: string[] | null; reason: string | null }>; episodes: Array<{ id: string; number: string; program: string | null; care_manager_id: string | null }>; diagnoses: Array<{ id: string; code: string | null; description: string }> }
const need = (label: string) => [{ required: true, message: `${label} is required.` }];
export interface OrderStart { type?: string; names?: string[]; reason?: string; monitoring_id?: string | null }
const FIRST = ['lab', 'imaging', 'equipment'];
const RESULT = ['lab', 'imaging', 'point_of_care'];

/** The tests or items, ticked in a list that is searched, with what is known about each: its last value, or that it is already ordered. A name that is in no list can be added. */
function Tests({ value = [], onChange, names, note, ordered }: { value?: string[]; onChange?: (v: string[]) => void; names: string[]; note: (name: string) => string; ordered: string[] }) {
  const [find, setFind] = useState(''); const typed = find.trim(); const all = [...new Set([...names, ...value])];
  const found = typed ? all.filter((n) => n.toLowerCase().includes(typed.toLowerCase())) : [...value, ...all.filter((n) => !value.includes(n) && !ordered.includes(n)).slice(0, Math.max(0, 6 - value.length)), ...all.filter((n) => !value.includes(n) && ordered.includes(n))];
  // What is already ordered stands apart, under its own words, after what is not.
  const shown = names.filter((n) => found.includes(n)).concat(found.filter((n) => !names.includes(n))); const fresh = shown.filter((n) => !ordered.includes(n)); const taken = shown.filter((n) => ordered.includes(n)); const again = value.filter((n) => ordered.includes(n));
  const tick = (name: string) => <li key={name}><Checkbox checked={value.includes(name)} onChange={(e) => set(name, e.target.checked)}><span>{name}</span>{note(name) && <small>{note(name)}</small>}</Checkbox></li>;
  const set = (name: string, on: boolean) => onChange?.(on ? [...value, name] : value.filter((n) => n !== name));
  const own = typed && !all.some((n) => n.toLowerCase() === typed.toLowerCase());
  const add = () => { if (!own) return; set(typed, true); setFind(''); };
  return (
    <div className="or-tests">
      <Input prefix={<Icon name="search" size={16} />} allowClear placeholder="Search, or type a name" aria-label="Search tests" value={find} onChange={(e) => setFind(e.target.value)} onPressEnter={(e) => { e.preventDefault(); add(); }} />
      {fresh.length > 0 && <ul>{fresh.map(tick)}</ul>}
      {taken.length > 0 && <div className="or-taken"><b>Already ordered</b><ul>{taken.map(tick)}</ul></div>}
      {again.length > 0 && <p className="or-again" role="status">{again.join(', ')} {again.length === 1 ? 'is' : 'are'} already ordered. To order again, you will be asked for a reason.</p>}
      {own && <Button className="sec-add" icon={<Icon name="plus" />} onClick={add}>Add “{typed}”</Button>}
    </div>
  );
}

export function NewOrder({ memberId, start = {}, open, past, results, onClose, onSaved }: { memberId: string; start?: OrderStart; /** Orders that are under way, and all of them. */ open: OrderRow[]; past: OrderRow[]; results: RecordRow[]; onClose: () => void; onSaved: (r: RecordRow) => void }) {
  const { meta, picklist } = useMeta(); const { modal, message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [org, setOrg] = useState<string | null>(null); const [failed, setFailed] = useState<string | null>(null); const [more, setMore] = useState(false); const v = (Form.useWatch([], form) ?? {}) as Record<string, unknown>; const phone = useSize() === 'phone';
  const q = useQuery({ queryKey: ['orders', 'form', memberId], queryFn: () => api<Data>(`/api/orders/form?member_id=${memberId}`) }); const d = q.data;
  const type = (v.type as string | undefined) ?? start.type ?? 'lab'; const names = (v.items as string[] | undefined) ?? []; const catalog = (d?.items ?? []).filter((i) => i.type === type); const result = RESULT.includes(type);
  // What this member had before stands beside the agency's list, with its unit and range.
  const had = past.filter((o) => o.type === type).flatMap((o) => (o.items as Item[] | null) ?? []);
  const offered = [...new Set([...had.map((i) => i.name), ...catalog.map((i) => i.name)])];
  const itemOf = (name: string): Item & Partial<Orderable> => catalog.find((c) => c.name === name) ?? had.find((i) => i.name === name) ?? { name };
  const known = names.map(itemOf) as Array<Partial<Orderable> & Item>; const questions = [...new Set(known.flatMap((k) => (k.questions ?? '').split('\n').map((x) => x.trim()).filter(Boolean)))];
  const onWay = open.filter((o) => !['final', 'corrected'].includes(String(o.status))); const itemsOf = (o: OrderRow) => (o.items as Item[] | null) ?? [];
  const ordered = onWay.flatMap((o) => itemsOf(o).map((i) => i.name));
  const noteOf = (name: string) => {
    const on = onWay.find((o) => itemsOf(o).some((i) => i.name === name)); if (on) return on.status === 'unsigned' ? `Ordered ${shortDay(on.ordered_on)}, not signed yet` : on.due_on ? `Ordered ${shortDay(on.ordered_on)}, expected ${shortDay(on.due_on)}` : `Ordered ${shortDay(on.ordered_on)}`;
    const last = results.filter((r) => r.test_name === name).map((r) => ({ r, on: String(r.collected_on ?? r.resulted_on ?? '').slice(0, 10) })).sort((a, b) => b.on.localeCompare(a.on))[0];
    return last ? `Last ${shortDay(last.on)}, ${[last.r.value, last.r.unit].filter(Boolean).map(String).join(' ')}` : '';
  };
  const changed = (x: Record<string, unknown>) => {
    setDirty(true);
    if ('group' in x) form.setFieldsValue({ type: x.group === 'other' ? 'point_of_care' : x.group, items: [], set: undefined, collect_here: x.group === 'other' });
    if ('type' in x) form.setFieldsValue({ items: [], set: undefined, collect_here: x.type === 'point_of_care' });
    if ('set' in x) { const s = d?.sets.find((y) => y.id === x.set); if (s) form.setFieldsValue({ items: [...new Set([...names, ...(s.item_ids ?? []).flatMap((id) => d!.items.find((i) => i.id === id)?.name ?? [])])], reason: form.getFieldValue('reason') || s.reason }); }
    if ('episode_id' in x) { const e = d?.episodes.find((y) => y.id === x.episode_id); if (e?.care_manager_id) form.setFieldsValue({ responsible_id: e.care_manager_id }); }
  };
  const save = async (x: Record<string, unknown>) => {
    setBusy(true); setFailed(null); const { set: _set, items: _items, group: _group, answers, who, ...rest } = x; void _set; void _items; void _group; const answered = (answers as string[] | undefined) ?? [];
    try {
      const { record } = await api<{ record: RecordRow }>('/api/orders', { json: { ...rest, performer_name: org ?? rest.performer_name ?? null, type, member_id: memberId, monitoring_id: start.monitoring_id ?? null, ordered_by: who === 'outside' ? null : who, items: names.map((name) => { const k = itemOf(name); return { item_id: k.id ?? k.item_id ?? undefined, name, code: k.code, loinc_code: k.loinc_code, unit: k.unit, reference_range: k.reference_range, specimen: k.specimen }; }), answers: questions.map((question, i) => ({ question, answer: answered[i] ?? '' })), fasting: Boolean(x.fasting) || known.some((k) => k.fasting), collect_here: Boolean(x.collect_here), repeat_unit: x.repeat_every ? x.repeat_unit : null } });
      void message.success(who === 'outside' ? 'Order added' : 'Order added. It is sent after the signature.'); onSaved(record);
    } catch (e) { setFailed(problem(e)); document.querySelector('.or-new .ant-drawer-body')?.scrollTo({ top: 0 }); } finally { setBusy(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose()); const sets = (d?.sets ?? []).filter((s) => s.type === type); const only = d?.episodes.length === 1 ? d.episodes[0]! : undefined; const mine = d?.prescribers.some((p) => p.id === meta.user.id);
  const kinds = (picklist('order_type')?.options ?? []).filter((o) => o.active !== false);
  const pick = (values: string[]) => kinds.filter((o) => values.includes(o.value)).map((o) => ({ value: o.value, label: o.value === 'lab' ? 'Lab' : o.value === 'equipment' ? 'Equipment' : o.label }));
  const rest = kinds.filter((o) => !FIRST.includes(o.value)).map((o) => o.value);
  return (
    <Drawer open rootClassName="sec-panel or-new" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} title="New order" onClose={close} footer={<div className="sec-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!d} onClick={() => form.submit()}>Add order</Button></div>}>
      {!d ? (q.error ? <Notice of={[{ tone: 'bad', title: problem(q.error, 'The order form could not be loaded.') }]} /> : <Skeleton active />) : (
        <Form form={form} layout="vertical" requiredMark={false} onValuesChange={changed} onFinish={(x) => void save(x as Record<string, unknown>)} onFinishFailed={() => setMore(true)} scrollToFirstError initialValues={{ group: FIRST.includes(start.type ?? 'lab') ? start.type ?? 'lab' : 'other', type: start.type ?? 'lab', items: start.names ?? [], reason: start.reason, priority: 'routine', ordered_on: agencyToday(), repeat_unit: 'month', who: mine ? meta.user.id : d.prescribers.length === 1 ? d.prescribers[0]!.id : d.prescribers.length ? undefined : 'outside', episode_id: only?.id, responsible_id: only?.care_manager_id ?? meta.user.id, collect_here: start.type === 'point_of_care' }}>
          <Notice of={[failed && { tone: 'bad', title: failed }]} />
          <Form.Item name="group"><Radio.Group className="sec-pick or-kinds" optionType="button" aria-label="Kind of order" options={[...pick(FIRST), ...(rest.length ? [{ value: 'other', label: 'Other' }] : [])]} /></Form.Item>
          <Form.Item name="type" hidden={v.group !== 'other'}><Radio.Group className="sec-pick" optionType="button" aria-label="Other kind of order" options={pick(rest)} /></Form.Item>
          <Form.Item name="items" label={result ? 'Tests' : 'Items'} rules={[{ required: true, type: 'array', min: 1, message: result ? 'Tests is required.' : 'Items is required.' }]}><Tests key={type} names={offered} note={noteOf} ordered={ordered} /></Form.Item>
          {questions.map((x, i) => <Form.Item key={x} name={['answers', i]} label={x} rules={need('An answer')}><Input maxLength={500} /></Form.Item>)}
          <div className="sec-when">
            {d.diagnoses.length > 0 && <Form.Item name="diagnosis_ids" label="For which diagnosis"><Select mode="multiple" optionFilterProp="label" aria-label="For which diagnosis" placeholder="Choose" options={d.diagnoses.map((x) => ({ value: x.id, label: x.description }))} /></Form.Item>}
            <Form.Item name="due_on" label={result ? 'Result due' : 'Due'}><DateInput /></Form.Item>
          </div>
          {type !== 'point_of_care' && <Form.Item name="organization_id" label={type === 'lab' ? 'Lab' : type === 'imaging' ? 'Imaging center' : 'Supplier'}><LookupInput object="organization" onPick={setOrg} /></Form.Item>}
          <Form.Item name="who" label="Ordered by" rules={need('Ordered by')}><Select showSearch={searchBox(d.prescribers.length + 1)} options={[...d.prescribers.map((p) => ({ value: p.id, label: p.name })), { value: 'outside', label: 'Provider outside the agency' }]} /></Form.Item>
          {v.who === 'outside' && <Form.Item name="ordering_name" label="Provider name" rules={need('Provider name')}><Input maxLength={160} /></Form.Item>}
          <Form.Item name="priority" label="How soon" rules={need('How soon')}><Radio.Group className="sec-pick" optionType="button" options={(picklist('order_priority')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          {!more && <Button className="sec-add" icon={<Icon name="plus" />} onClick={() => setMore(true)}>More</Button>}
          <div hidden={!more}>
            <Form.Item name="reason" label="Reason for the order"><Input maxLength={500} /></Form.Item>
            {type !== 'point_of_care' && !v.organization_id && <Form.Item name="performer_name" label="Name, if not in the list"><Input maxLength={160} /></Form.Item>}
            {sets.length > 0 && <Form.Item name="set" label="Order set"><Select allowClear showSearch={searchBox(sets.length)} options={sets.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>}
            {d.episodes.length > 0 && <Form.Item name="episode_id" label="Episode"><Select allowClear options={d.episodes.map((e) => ({ value: e.id, label: e.program ?? e.number }))} /></Form.Item>}
            <div className="sec-when">
              <Form.Item name="ordered_on" label="Order date" rules={need('Order date')}><DateInput what="Order date" max="today" /></Form.Item>
              <Form.Item name="responsible_id" label="Responsible staff" rules={need('Responsible staff')}><UserInput /></Form.Item>
            </div>
            <Form.Item name="instructions" label="Instructions"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
            <Space wrap>{['lab', 'point_of_care'].includes(type) && <Form.Item name="collect_here" valuePropName="checked"><Checkbox>Collected at the agency</Checkbox></Form.Item>}{type === 'lab' && <Form.Item name="fasting" valuePropName="checked"><Checkbox>Fasting</Checkbox></Form.Item>}<Form.Item name="sensitive" valuePropName="checked"><Checkbox>Restricted</Checkbox></Form.Item></Space>
            <Form.Item label="Standing order, repeat every"><Space.Compact className="ss-full"><Form.Item name="repeat_every" noStyle><InputNumber min={1} max={104} aria-label="Repeat every" /></Form.Item><Form.Item name="repeat_unit" noStyle><PicklistInput picklist="order_repeat" /></Form.Item></Space.Compact></Form.Item>
            {Boolean(v.repeat_every) && <Form.Item name="repeat_until" label="Repeat until" rules={need('Repeat until')}><DateInput /></Form.Item>}
          </div>
        </Form>
      )}
    </Drawer>
  );
}
