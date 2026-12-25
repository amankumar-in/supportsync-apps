// The agency's own billing and booking rules: written as a draft, tested on charges of the last 12 months, then published with a first day. A published version
// opens to read; it ends, or a new version takes over. Precedents: the claim rule builders of the leading practice systems and the versions of their form builders.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Tabs } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, PicklistInput, DateSince } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Count, Facts, Head, Nothing, Notice, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { useAll, useBillingRefresh } from './data';
import { datesOf, None } from './setupShared';
import { count, errorText, FormError, LoadError, paths, placeError, required, usePickLabel } from './shared';

type Field = 'payer' | 'program' | 'staff' | 'code' | 'modifier' | 'diagnosis' | 'place_of_service' | 'staff_classification' | 'contact_method' | 'units' | 'minutes' | 'charge' | 'days_since_service' | 'member_age';
type Op = 'is' | 'is_not' | 'more_than' | 'less_than' | 'is_empty' | 'is_not_empty'; interface Condition { field: Field; op: Op; values: string[] }
type Level = 'hold' | 'warning' | 'require' | 'set'; type Applies = 'charge' | 'appointment'; type State = 'draft' | 'later' | 'on' | 'ended';
interface Wording { category?: string | null; applies: Applies[]; conditions: Condition[]; level: Level; field?: string | null; value?: string | null; hold_reason?: string | null; effective_from?: string | null; effective_to?: string | null }
interface Rule extends Wording {
  id: string; rule_id: string; version: number; name: string; state: State; message: string; owner: string; charges: number; published_by_name: string | null; published_at: string | null; ended_by_name: string | null; ended_at: string | null; end_reason: string | null;
  tested: { at: string; by: string; tried: number; met: number; current: boolean } | null;
}
type Outcome = 'held' | 'warned' | 'set' | 'filled' | 'passes' | 'other_dates';
interface Tried { tried: number; open: number; counts: Record<Outcome, number>; examples: Array<{ id: string; number: string; date: string; code: string; units: number | null; outcome: Outcome }> }
const FIELDS: Array<{ value: Field; label: string; kind: 'record' | 'staff' | 'list' | 'codes' | 'number'; /** Known when an appointment is booked. */ booking?: true }> = [
  { value: 'payer', label: 'Payer', kind: 'record', booking: true }, { value: 'program', label: 'Program', kind: 'record', booking: true }, { value: 'staff', label: 'Rendering provider', kind: 'staff', booking: true }, { value: 'staff_classification', label: 'Staff classification', kind: 'list', booking: true }, { value: 'code', label: 'Procedure code', kind: 'codes', booking: true },
  { value: 'modifier', label: 'Modifier', kind: 'codes' }, { value: 'diagnosis', label: 'Diagnosis', kind: 'codes' }, { value: 'place_of_service', label: 'Place of service', kind: 'list' }, { value: 'contact_method', label: 'Contact method', kind: 'list' }, { value: 'units', label: 'Units', kind: 'number' }, { value: 'minutes', label: 'Minutes', kind: 'number', booking: true },
  { value: 'charge', label: 'Charge amount', kind: 'number' }, { value: 'days_since_service', label: 'Days since the service', kind: 'number' }, { value: 'member_age', label: 'Age of the member', kind: 'number', booking: true },
];
const OPS: Array<{ value: Op; label: string }> = [{ value: 'is', label: 'is' }, { value: 'is_not', label: 'is not' }, { value: 'more_than', label: 'is more than' }, { value: 'less_than', label: 'is less than' }, { value: 'is_empty', label: 'is empty' }, { value: 'is_not_empty', label: 'is filled in' }];
const kindOf = (f: Field) => FIELDS.find((x) => x.value === f)!.kind; const opsFor = (f: Field) => OPS.filter((o) => kindOf(f) === 'number' || !['more_than', 'less_than'].includes(o.value)); const needsValue = (op: Op) => !['is_empty', 'is_not_empty'].includes(op);
const OWNERS = [['billing', 'Billing specialist'], ['care_manager', 'Lead care manager'], ['supervisor', 'Supervisor'], ['intake', 'Intake coordinator'], ['administrator', 'Agency administrator'], ['privacy', 'Privacy officer'], ['writer', 'Staff member who wrote the note']].map(([value, label]) => ({ value: value!, label: label! }));
const ASKED = [['referring_provider', 'Referring provider'], ['supervising_provider', 'Supervising provider'], ['place_of_service', 'Place of service'], ['modifier', 'Modifier'], ['diagnosis', 'Diagnosis'], ['authorization', 'Authorization'], ['minutes', 'Minutes'], ['start_time', 'Start time'], ['line_note', 'Line note']].map(([value, label]) => ({ value: value!, label: label! }));
const LEVELS: Array<{ value: Level; label: string }> = [{ value: 'hold', label: 'Stop' }, { value: 'warning', label: 'Warn' }, { value: 'require', label: 'Ask for a field' }, { value: 'set', label: 'Fill in a field' }];
const OUTCOMES: Record<Outcome, string> = { held: 'Held', warned: 'Warning', set: 'Filled in', filled: 'Has the field', passes: 'Passes', other_dates: 'Outside the dates' };
const TABS: Array<{ key: string; label: string; states: State[]; empty: string }> = [{ key: 'on', label: 'In use', states: ['on', 'later'], empty: 'No billing rules in use' }, { key: 'draft', label: 'Drafts', states: ['draft'], empty: 'No drafts' }, { key: 'ended', label: 'Ended', states: ['ended'], empty: 'No ended rules' }];

type Names = (f: Field) => Array<{ value: string; label: string }>;
function useNames(): Names {
  const { meta, picklist } = useMeta(); const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }); const programs = useAll('program', { sort: [{ field: 'name', dir: 'asc' }] });
  return (f) => (f === 'payer' || f === 'program' ? ((f === 'payer' ? payers : programs).data ?? []).map((r) => ({ value: r.id, label: String(r._name ?? r.name) })) : f === 'staff' ? meta.people.map((p) => ({ value: p.id, label: p.name })) : kindOf(f) === 'list' ? (picklist(f)?.options ?? []).map((o) => ({ value: o.value, label: o.label })) : []);
}
const whenOf = (r: Rule, names: Names) => r.conditions.map((c) => `${FIELDS.find((f) => f.value === c.field)?.label ?? ''} ${OPS.find((o) => o.value === c.op)?.label ?? ''}${needsValue(c.op) ? ` ${c.values.map((v) => names(c.field).find((n) => n.value === v)?.label ?? v).join(' or ')}` : ''}`).join(', and ');
function useThen() {
  const pick = usePickLabel();
  return (r: Rule) => { const field = ASKED.find((a) => a.value === r.field)?.label.toLowerCase() ?? ''; return r.level === 'set' ? `Fill in ${field} ${r.field === 'place_of_service' ? pick('place_of_service', r.value) ?? r.value : r.value}` : r.level === 'require' ? `Hold the charge without ${field}` : r.level === 'warning' ? 'Warn' : r.applies.length > 1 ? 'Stop the charge and the booking' : r.applies[0] === 'appointment' ? 'Stop the booking' : 'Hold the charge'; };
}

export function ChargeRules() {
  const q = useQuery({ queryKey: ['billing', 'charge-rules'], queryFn: () => act<{ rules: Rule[]; can_edit: boolean }>('get_charge_rules', {}) }); const [params, setParams] = useSearchParams(); const pick = usePickLabel(); const names = useNames(); const then = useThen();
  const [open, setOpen] = useState<string | null>(null); const list = q.data?.rules ?? []; const canEdit = Boolean(q.data?.can_edit); const tab = TABS.find((t) => t.key === params.get('show')) ?? TABS[0]!; const rows = list.filter((r) => tab.states.includes(r.state)); const at = list.find((r) => r.id === open) ?? null;
  const add = canEdit && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>Add rule</Button>; const show = (key: string) => setParams((now) => { const next = new URLSearchParams(now); if (key === 'on') next.delete('show'); else next.set('show', key); return next; }, { replace: true });
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load billing rules" />;
  return (
    <>
      <Head title="Billing rules" back={{ to: paths.charges, label: 'Charges' }} actions={list.length > 0 && add} />
      {list.length > 0 && <Tabs className="ss-view-tabs" activeKey={tab.key} onChange={show} items={TABS.map((t) => { const n = list.filter((r) => t.states.includes(r.state)).length; return { key: t.key, label: <>{t.label}{n && t.key !== 'ended' ? <Count n={n} /> : null}</> }; })} />}
      <DataTable<Rule> rowKey="id" loading={q.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['When', 'Then', 'Dates']} opens={{ run: (r) => setOpen(r.id) }} locale={{ emptyText: list.length ? <Nothing title={tab.empty} /> : <Nothing title="No billing rules" action={add} /> }} columns={[
        { title: 'Rule', key: 'n', render: (_, r) => <span className="bl-needs"><b>{r.name}</b><span className="bl-under">{[`Version ${r.version}`, r.category && pick('billing_rule_category', r.category)].filter(Boolean).join(', ')}</span></span> },
        { title: 'When', key: 'w', render: (_, r) => <span className="bl-needs">{whenOf(r, names)}</span> }, { title: 'Then', key: 't', render: (_, r) => then(r) },
        ...(tab.key === 'draft' ? [{ title: 'Test', key: 'x', render: (_: unknown, r: Rule) => (r.tested?.current ? <Status tone="good">Tested</Status> : <Status tone="warn">To test</Status>) }]
          : [{ title: 'Dates', key: 'd', render: (_: unknown, r: Rule) => <span className="bl-row">{datesOf(r)}{r.state === 'later' && <Status tone="info">Starts later</Status>}</span> }, ...(tab.key === 'on' ? [{ title: 'Open charges', key: 'c', align: 'right' as const, render: (_: unknown, r: Rule) => r.charges }] : [{ title: 'Why it ended', key: 'y', render: (_: unknown, r: Rule) => <span className="bl-needs">{r.end_reason ?? ''}</span> }])]),
      ]} />
      {open === 'new' || at?.state === 'draft' ? <DraftPanel key={open} rule={open === 'new' ? null : at} names={names} canEdit={canEdit} onSaved={setOpen} onClose={() => setOpen(null)} onPublished={() => { setOpen(null); show('on'); }} />
        : at && <VersionPanel key={at.id} rule={at} versions={list.filter((r) => r.rule_id === at.rule_id && r.id !== at.id)} names={names} canEdit={canEdit} onOpen={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

function ConditionRow({ value, onChange, onRemove, names, booking }: { value?: Condition; onChange?: (c: Condition) => void; onRemove?: () => void; names: Names; booking: boolean }) {
  const c = value ?? { field: 'payer', op: 'is', values: [] }; const kind = kindOf(c.field); const options = names(c.field); const put = (x: Partial<Condition>) => onChange?.({ ...c, ...x }); const fields = FIELDS.filter((f) => !booking || f.booking || f.value === c.field);
  return (
    <div className="bl-cond">
      <Select aria-label="What to look at" value={c.field} showSearch={searchBox(fields.length)} onChange={(field: Field) => put({ field, op: opsFor(field).some((o) => o.value === c.op) ? c.op : 'is', values: [] })} options={fields} />
      <Select aria-label="How to compare" value={c.op} onChange={(op: Op) => put({ op, values: needsValue(op) ? c.values : [] })} options={opsFor(c.field)} />
      {!needsValue(c.op) ? <span /> : kind === 'number' ? <InputNumber aria-label="Value" className="ss-full" min={0} value={c.values[0] ? Number(c.values[0]) : null} onChange={(v) => put({ values: v === null ? [] : [String(v)] })} />
        : kind === 'codes' ? <Select aria-label="Codes" mode="tags" open={false} suffix={null} className="bl-mono" tokenSeparators={[' ', ',']} value={c.values} onChange={(v: string[]) => put({ values: v.map((x) => x.toUpperCase()) })} placeholder={c.field === 'diagnosis' ? 'F1* or Z59.01' : c.field === 'modifier' ? 'U1' : 'G9012'} />
          : <Select aria-label="Any of" mode="multiple" popupMatchSelectWidth={false} showSearch={searchBox(options.length)} value={c.values} onChange={(v: string[]) => put({ values: v })} options={options} placeholder="Any of" />}
      {onRemove ? <Button type="text" icon={<Icon name="trash" />} aria-label="Remove condition" onClick={onRemove} /> : <span />}
    </div>
  );
}

function TestResult({ of: t }: { of: Tried }) {
  const said = (Object.keys(OUTCOMES) as Outcome[]).filter((o) => t.counts[o]).map((o) => `${t.counts[o].toLocaleString()} ${OUTCOMES[o].toLowerCase()}`).join(', ');
  return (
    <Section title="Test on the last 12 months">
      <p role="status">{t.tried ? <><b>{count(t.tried, 'charge')}</b>: {said}.{t.open ? ` ${count(t.open, 'open charge')} would change when the rule is published.` : ''}</> : 'There are no charges to test on.'}</p>
      {t.examples.length > 0 && <DataTable<Tried['examples'][number]> opens={{ to: (e) => `${paths.charges}?tab=all&charge=${e.id}` }} rowKey="id" dataSource={t.examples} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Service', 'Date of service', 'Result']} columns={[
        { title: 'Charge', key: 'n', render: (_, e) => <b>{e.number}</b> }, { title: 'Date of service', key: 'd', render: (_, e) => formatDate(e.date) }, { title: 'Service', key: 'c', render: (_, e) => <span className="bl-code">{e.code}</span> }, { title: 'Units', key: 'u', align: 'right', render: (_, e) => e.units }, { title: 'Result', key: 'r', render: (_, e) => <Status tone={e.outcome === 'held' || e.outcome === 'warned' ? 'warn' : e.outcome === 'set' ? 'info' : 'none'}>{OUTCOMES[e.outcome]}</Status> },
      ]} />}
    </Section>
  );
}

type Values = Wording & { name: string; message: string; owner: string };
function DraftPanel({ rule, names, canEdit, onSaved, onClose, onPublished }: { rule: Rule | null; names: Names; canEdit: boolean; onSaved: (id: string) => void; onClose: () => void; onPublished: () => void }) {
  const [form] = Form.useForm<Values>(); const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null); const [dirty, setDirty] = useState(!rule); const [tried, setTried] = useState<Tried | null>(null); const [id, setId] = useState(rule?.id ?? null);
  const applies = (Form.useWatch('applies', form) ?? rule?.applies ?? ['charge']) as Applies[]; const level = (Form.useWatch('level', form) ?? rule?.level ?? 'hold') as Level; const field = Form.useWatch('field', form) as string | null | undefined; const booking = applies.includes('appointment'); const [tested, setTested] = useState(Boolean(rule?.tested?.current)); const ready = !dirty && tested;
  const cancel = () => { if (dirty && form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const store = async (v: Values): Promise<string> => { const r = await act<{ id: string }>('save_charge_rule', { ...(id ? { id } : {}), ...v, name: v.name.trim(), message: v.message.trim(), category: v.category ?? null, field: ['require', 'set'].includes(v.level) ? v.field ?? null : null, value: v.level === 'set' ? v.value ?? null : null, hold_reason: v.hold_reason ?? null, effective_from: v.effective_from ?? null, effective_to: v.effective_to ?? null }); setId(r.id); setDirty(false); return r.id; };
  const step = async (kind: 'save' | 'test' | 'publish') => {
    const v = await form.validateFields().catch(() => null); if (!v) return; if (kind === 'publish' && !v.effective_from) { form.setFields([{ name: 'effective_from', errors: ['First day is required.'] }]); return; } setBusy(kind); setError(null);
    try {
      const saved = dirty || !id ? await store(v) : id;
      if (kind === 'save') { message.success('Draft saved'); refresh(); onClose(); return; }
      if (kind === 'test') { setTried(await act<Tried>('test_charge_rule', { id: saved })); setTested(true); refresh(); onSaved(saved); return; }
      const r = await act<{ checked: number }>('publish_charge_rule', { id: saved, effective_from: v.effective_from, effective_to: v.effective_to ?? null }); message.success(`Rule published${r.checked ? `, ${count(r.checked, 'charge')} checked again` : ''}`); refresh(); onPublished();
    } catch (e) { setError(placeError(form as never, e)); } finally { setBusy(null); }
  };
  const remove = () => modal.confirm({ title: 'Delete this draft?', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await act('remove_charge_rule', { id: id! }); message.success('Draft deleted'); refresh(); onClose(); } catch (e) { message.error(errorText(e)); } } });
  return (
    <Drawer open size={960} rootClassName="bl-phone-drawer" onClose={cancel} title={<span className="bl-row">{rule ? rule.name : 'Add rule'}{rule && <Status tone="none">{`Draft, version ${rule.version}`}</Status>}</span>}
      footer={canEdit && <><FormError>{error}</FormError><div className="bl-dialog-foot"><span>{id && <Button type="text" danger onClick={remove}>Delete draft</Button>}</span><Button onClick={cancel}>Cancel</Button>{dirty && <Button data-saves loading={busy === 'save'} onClick={() => void step('save')}>Save draft</Button>}{ready ? <Button type="primary" loading={busy === 'publish'} onClick={() => void step('publish')}>Publish</Button> : <Button type="primary" loading={busy === 'test'} onClick={() => void step('test')}>Test</Button>}</div></>}>
      <Form form={form} layout="vertical" requiredMark="optional" className="bl-form" disabled={!canEdit} initialValues={rule ?? { applies: ['charge'], conditions: [{ field: 'payer', op: 'is', values: [] }], level: 'hold', owner: 'billing' }}
        onValuesChange={(changed: Partial<Values>) => { setDirty(true); setTried(null); if (!('effective_from' in changed || 'effective_to' in changed || 'name' in changed || 'message' in changed || 'owner' in changed || 'category' in changed || 'hold_reason' in changed)) setTested(false); if (changed.applies?.includes('appointment') && !['hold', 'warning'].includes(level)) form.setFieldValue('level', 'hold'); }}>
        <div className="bl-form-row"><Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={80} autoFocus={!rule} /></Form.Item><Form.Item name="category" label="Category"><PicklistInput picklist="billing_rule_category" /></Form.Item></div>
        <Form.Item name="applies" required label="Checks" rules={[required('Checks')]}><Checkbox.Group options={[{ value: 'charge', label: 'Charges' }, { value: 'appointment', label: 'Appointments when they are booked' }]} /></Form.Item>
        <h3>When all of this is true</h3>
        <Form.List name="conditions">{(fields, { add, remove: drop }) => (
          <div className="bl-conds">
            {fields.map((f) => <Form.Item key={f.key} name={f.name} rules={[{ validator: async (_, c: Condition) => { if (needsValue(c.op) && !c.values.length) throw new Error('Choose a value.'); } }]}><ConditionRow names={names} booking={booking} onRemove={fields.length > 1 ? () => drop(f.name) : undefined} /></Form.Item>)}
            {fields.length < 10 && <Button icon={<Icon name="plus" />} onClick={() => add({ field: 'code', op: 'is', values: [] })}>Add condition</Button>}
          </div>)}
        </Form.List>
        <h3>Then</h3>
        <Form.Item name="level" required label="What happens"><Choose options={booking ? LEVELS.slice(0, 2) : LEVELS} onChange={() => form.setFieldsValue({ field: null, value: null })} /></Form.Item>
        {level === 'require' && <Form.Item name="field" label="Field" extra="The charge is held while it is empty." rules={[required('Field')]}><Select options={ASKED} /></Form.Item>}
        {level === 'set' && <div className="bl-form-row"><Form.Item name="field" label="Field" rules={[required('Field')]}><Choose options={ASKED.filter((a) => ['place_of_service', 'modifier'].includes(a.value))} onChange={() => form.setFieldValue('value', null)} /></Form.Item>{field === 'place_of_service' ? <Form.Item name="value" label="Place of service" rules={[required('Place of service')]}><PicklistInput picklist="place_of_service" /></Form.Item> : field === 'modifier' && <Form.Item name="value" label="Modifier" rules={[required('Modifier'), { pattern: /^[A-Za-z0-9]{2}$/, message: 'Enter 2 letters or digits.' }]}><Input maxLength={2} className="bl-code" /></Form.Item>}</div>}
        {['hold', 'require'].includes(level) && applies.includes('charge') && <Form.Item name="hold_reason" label="Hold reason"><PicklistInput picklist="hold_reason" /></Form.Item>}
        <Form.Item name="message" label={level === 'set' ? 'Why' : 'What to fix'} rules={[required(level === 'set' ? 'Why' : 'What to fix')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={300} /></Form.Item>
        <Form.Item name="owner" required label="Who fixes it" hidden={level === 'set'}><Select options={OWNERS} /></Form.Item>
        <h3>Dates of service</h3>
        <div className="bl-form-row"><Form.Item name="effective_from" label="First day"><DateInput /></Form.Item><Form.Item name="effective_to" label="Last day, if known"><DateSince since="effective_from" what="Last day, if known" /></Form.Item></div>
      </Form>
      {tried && <TestResult of={tried} />}
      {!tried && rule?.tested && <p className="ss-quiet">{`Tested ${formatDateTime(rule.tested.at)} by ${rule.tested.by}: ${rule.tested.met.toLocaleString()} of ${count(rule.tested.tried, 'charge')} met the conditions.`}{tested ? '' : ' The conditions changed since.'}</p>}
    </Drawer>
  );
}

function VersionPanel({ rule: r, versions, names, canEdit, onOpen, onClose }: { rule: Rule; versions: Rule[]; names: Names; canEdit: boolean; onOpen: (id: string) => void; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const pick = usePickLabel(); const then = useThen(); const [ending, setEnding] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [form] = Form.useForm<{ last_day?: string | null; reason: string }>();
  const draft = versions.find((v) => v.state === 'draft'); const live = r.state !== 'ended';
  const renew = async () => { setBusy(true); try { const made = await act<{ id: string }>('new_charge_rule_version', { id: r.id }); await refresh(); onOpen(made.id); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const end = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null); try { const out = await act<{ checked: number }>('end_charge_rule', { id: r.id, last_day: v.last_day ?? null, reason: v.reason.trim() }); message.success(`Rule ended${out.checked ? `, ${count(out.checked, 'charge')} checked again` : ''}`); refresh(); onClose(); } catch (e) { setError(placeError(form as never, e)); setBusy(false); } };
  return (
    <Drawer open size={640} rootClassName="bl-phone-drawer" onClose={onClose} title={<span className="bl-row">{r.name}<Status tone={r.state === 'on' ? 'good' : r.state === 'later' ? 'info' : 'none'}>{r.state === 'on' ? 'In use' : r.state === 'later' ? 'Starts later' : 'Ended'}</Status></span>}
      footer={!canEdit ? null : ending ? <><FormError>{error}</FormError><div className="bl-dialog-foot"><span /><Button onClick={() => setEnding(false)}>Cancel</Button><Button danger type="primary" loading={busy} onClick={() => void end()}>End rule</Button></div></>
        : <div className="bl-dialog-foot"><span>{live && <Button type="text" danger onClick={() => setEnding(true)}>End rule</Button>}</span><Button type="primary" loading={busy} onClick={() => (draft ? onOpen(draft.id) : void renew())}>{draft ? 'Open the draft' : 'New version'}</Button></div>}>
      {ending ? <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="last_day" label="Last day of service" extra="Left empty, it stops for every charge that is not on a claim yet."><DateInput /></Form.Item><Form.Item name="reason" label="Reason" rules={[required('Reason')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={300} /></Form.Item>
      </Form> : <>
        <Notice of={[r.end_reason && { tone: 'info', title: `Ended${r.ended_by_name ? ` by ${r.ended_by_name}` : ''}${r.ended_at ? ` on ${formatDate(r.ended_at)}` : ''}`, why: r.end_reason }]} />
        <Section title={`Version ${r.version}`}><Facts items={[['When', whenOf(r, names)], ['Then', then(r)], [r.level === 'set' ? 'Why' : 'What to fix', r.message], r.level !== 'set' && ['Who fixes it', OWNERS.find((o) => o.value === r.owner)?.label], r.hold_reason && ['Hold reason', pick('hold_reason', r.hold_reason)], r.category && ['Category', pick('billing_rule_category', r.category)], ['Dates of service', datesOf(r)], ['Published', r.published_at ? `${formatDateTime(r.published_at)} by ${r.published_by_name}` : <None key="n">Not recorded</None>], r.tested && ['Tested', `${r.tested.met.toLocaleString()} of ${count(r.tested.tried, 'charge')} met the conditions`], live && r.applies.includes('charge') && ['Open charges', r.charges]]} /></Section>
        {versions.length > 0 && <Section title="Other versions"><DataTable<Rule> rowKey="id" dataSource={versions} pagination={false} opens={{ run: (v) => onOpen(v.id) }} cards={['Dates', 'Published by']} columns={[{ title: 'Version', key: 'v', render: (_, v) => <span className="bl-row"><b>{v.version}</b>{v.state === 'draft' && <Status tone="none">Draft</Status>}</span> }, { title: 'Dates', key: 'd', render: (_, v) => (v.state === 'draft' ? '' : datesOf(v)) }, { title: 'Published by', key: 'p', render: (_, v) => v.published_by_name ?? '' }]} /></Section>}
      </>}
    </Drawer>
  );
}
