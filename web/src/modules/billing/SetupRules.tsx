// Payer rules: how each payer wants services reported, who confirmed it and since when. A question without an answer is shown as open, never guessed (BILL-005, 007, 020, 041).
// Precedent: payer-specific claim rules of the leading practice billing products, each with its source and dates.
import { App, Button, Form, Input, InputNumber } from 'antd';
import { PartTabs } from '../../platform/Views';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, PicklistInput, DateSince } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Count, Fold, Nothing, Section, Status, type Tone } from '../../ui/Page';
import { useAll, useBillingRefresh } from './data';
import { count, errorText, label, LoadError, required, usePickLabel } from './shared';
import { CODE_RULE, endAfterStart, MODIFIERS_RULE } from './SetupFeeSchedule';
import { periodOf, type Period } from './setupData';
import { datesOf, None, PanelForm, SetupPage, useSetupSave } from './setupShared';

interface Rule extends RecordRow { payer_id: string; contract_id: string | null; kind: string; report_as: string | null; service_code: string | null; contact_method: string | null; applies_to: string | null; place_of_service: string | null; modifiers: string | null; status: string; confirmed_by_name: string | null; confirmed_on: string | null; effective_from: string; effective_to: string | null; source: string | null; notes: string | null; days: number | null }
/** What each kind asks for: the fields of its form, the answers it allows and, where the name alone is not enough, what it decides. */
const KINDS: Record<string, { fields: string[]; allowed?: string[]; help?: string }> = {
  rendering_provider: { fields: ['report_as', 'service_code'], allowed: ['person', 'billing_only'], help: 'Rendering provider shown on the claim line.' },
  no_npi: { fields: ['report_as', 'service_code'], allowed: ['billing_only', 'supervisor', 'hold'], help: 'What is reported when the staff member has no NPI.' },
  incident_to: { fields: ['report_as', 'applies_to', 'service_code'], allowed: ['person', 'supervisor', 'person_and_supervisor'], help: 'Who is reported when a practitioner without a full license gives the service.' },
  taxonomy: { fields: ['report_as'], allowed: ['both', 'billing', 'rendering', 'none'], help: 'Taxonomy codes reported on the claim.' },
  telehealth_video: { fields: ['place_of_service', 'modifiers', 'service_code'], help: 'Place of service and modifiers of a visit by video.' }, telehealth_audio: { fields: ['place_of_service', 'modifiers', 'service_code'], help: 'Place of service and modifiers of a visit by phone.' },
  place_of_service: { fields: ['contact_method', 'place_of_service', 'service_code'], help: 'The place of service for one contact method.' },
  required_modifier: { fields: ['modifiers', 'service_code'], help: 'Modifiers that are added to every line, or to one code.' },
  code_choice: { fields: ['report_as'], allowed: ['per_15', 'per_day_code'], help: 'Code to use when the state allows two.' }, abn: { fields: ['service_code'], help: 'An advance notice must be on file before the service is billed.' },
  referring_provider: { fields: ['service_code'], help: 'A charge without a referring provider is held.' },
  filing_alert: { fields: ['days'], help: 'How long before the last day to file a charge or claim is shown as near its deadline. Without a rule, the agency’s own number counts.' },
  no_response: { fields: ['days'], help: 'After how long a sent claim without a decision is followed up. Without a rule, the agency’s own number counts.' },
};
const TONE: Record<string, Tone> = { confirmed: 'good', agency_policy: 'info', not_configured: 'warn' };
const FIELDS = ['report_as', 'service_code', 'contact_method', 'applies_to', 'place_of_service', 'modifiers'];

function RulePanel({ rule, payerId, payerName, contractId, kind, onClose }: { rule: Rule | null; payerId?: string; payerName?: string; contractId?: string; kind?: string; onClose: () => void }) {
  const save = useSetupSave(); const { can, picklist } = useMeta(); const { modal, message } = App.useApp(); const refresh = useBillingRefresh();
  const remove = () => modal.confirm({ title: 'Remove this rule?', content: 'Only for a rule entered by mistake. To end a rule, give it a last day.', okText: 'Remove', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/o/payer_coding_rule/${rule!.id}`, { method: 'DELETE' }); refresh(); message.success('Rule removed'); onClose(); } catch (e) { message.error(errorText(e)); } } });
  return (
    <PanelForm<Partial<Rule>> title={rule ? 'Change payer rule' : 'Add payer rule'} ok="Save rule" onClose={onClose} extra={rule && can('payer_coding_rule.delete') ? <Button type="text" danger onClick={remove}>Remove</Button> : undefined}
      initial={rule ? { ...rule, status: rule.status === 'not_configured' ? 'confirmed' : rule.status } : { payer_id: payerId, contract_id: contractId ?? null, kind, status: 'confirmed', effective_from: agencyToday() }}
      onSave={(_, form) => {
        const v = form.getFieldsValue(true) as Partial<Rule>; const own = KINDS[String(v.kind)]?.fields ?? []; const words = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : null); const confirmed = v.status === 'confirmed';
        return save('payer_coding_rule', rule?.id ?? null, { payer_id: v.payer_id, contract_id: v.contract_id ?? null, kind: v.kind, ...Object.fromEntries(FIELDS.map((f) => [f, own.includes(f) ? words((v as Record<string, unknown>)[f]) : null])), days: own.includes('days') ? v.days : null, status: v.status, confirmed_by_name: confirmed ? words(v.confirmed_by_name) : null, confirmed_on: confirmed ? v.confirmed_on : null, source: words(v.source), effective_from: v.effective_from, effective_to: v.effective_to ?? null, notes: words(v.notes), ...(rule ? { _version: rule.updated_at } : {}) }, 'Rule saved');
      }}>
      {(form) => <Form.Item noStyle shouldUpdate>{() => {
        const v = form.getFieldsValue(true) as Partial<Rule>; const k = KINDS[String(v.kind)]; const has = (f: string) => k?.fields.includes(f);
        return <>
          {!payerId && <Form.Item name="payer_id" label="Payer" rules={[required('Payer')]}><LookupInput object="payer" initialLabel={rule ? label(rule, 'payer_id') : payerName} /></Form.Item>}
          <Form.Item name="kind" label="Rule" rules={[required('Rule')]} extra={k?.help}><PicklistInput picklist="payer_rule_kind" disabled={Boolean(rule)} /></Form.Item>
          {has('contact_method') && <Form.Item name="contact_method" label="Contact method" rules={[required('Contact method')]}><PicklistInput picklist="outreach_method" /></Form.Item>}
          {has('report_as') && <Form.Item name="report_as" label="Report as" rules={[required('Report as')]}><Choose options={(picklist('payer_rule_report')?.options ?? []).filter((o) => k!.allowed!.includes(o.value)).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>}
          {has('days') && <Form.Item name="days" label="Days" rules={[required('Days')]}><InputNumber min={1} max={365} precision={0} /></Form.Item>}
          {has('applies_to') && <Form.Item name="applies_to" label="Staff"><PicklistInput picklist="payer_rule_staff" placeholder="Everyone without a full license" /></Form.Item>}
          {has('place_of_service') && <Form.Item name="place_of_service" label="Place of service" rules={v.kind === 'place_of_service' ? [required('Place of service')] : [{ validator: async (_: unknown, x: unknown) => { if (!x && !form.getFieldValue('modifiers')) throw new Error('Enter a place of service, modifiers, or both.'); } }]} dependencies={v.kind === 'place_of_service' ? [] : ['modifiers']}><PicklistInput picklist="place_of_service" /></Form.Item>}
          {(has('modifiers') || has('service_code')) && <div className="bl-form-row">{has('modifiers') && <Form.Item name="modifiers" label="Modifiers" rules={[...(v.kind === 'required_modifier' ? [required('Modifiers')] : []), MODIFIERS_RULE]}><Input className="bl-code" placeholder="95" /></Form.Item>}{has('service_code') && <Form.Item name="service_code" label="Procedure code" rules={[CODE_RULE]}><Input className="bl-code" maxLength={7} placeholder="All codes" /></Form.Item>}</div>}
          <Form.Item name="contract_id" label="Contract"><LookupInput object="payer_contract" placeholder="All contracts" initialLabel={rule ? label(rule, 'contract_id') : undefined} filters={v.payer_id ? [{ field: 'payer_id', op: 'eq', value: v.payer_id }] : undefined} /></Form.Item>
          <div className="bl-form-row"><Form.Item name="effective_from" label="From" rules={[required('From')]}><DateInput /></Form.Item><Form.Item name="effective_to" label="To" dependencies={['effective_from']} rules={[endAfterStart]}><DateSince since="effective_from" what="To" /></Form.Item></div>
          <Form.Item name="status" label="Source" rules={[required('Source')]}><Choose options={[{ value: 'confirmed', label: 'Health plan' }, { value: 'agency_policy', label: 'Agency policy' }]} /></Form.Item>
          {v.status === 'confirmed' && <div className="bl-form-row"><Form.Item name="confirmed_by_name" label="Person at the plan" rules={[required('Person at the plan')]}><Input maxLength={120} /></Form.Item><Form.Item name="confirmed_on" label="Confirmed on" rules={[required('Confirmed on')]}><DateInput /></Form.Item></div>}
          <Form.Item name="source" label="Document and page" rules={[required('Document and page')]}><Input maxLength={300} placeholder="Provider manual, section 7, page 14" /></Form.Item>
          <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        </>;
      }}</Form.Item>}
    </PanelForm>
  );
}

function useRuleWords() {
  const pick = usePickLabel();
  return (r: Rule) => [pick('outreach_method', r.contact_method), pick('payer_rule_report', r.report_as), pick('place_of_service', r.place_of_service), r.modifiers && `modifiers ${r.modifiers}`, r.applies_to && r.applies_to !== 'all' && pick('payer_rule_staff', r.applies_to).toLowerCase(), r.days && count(r.days, 'day'), r.service_code && `for ${r.service_code}`].filter(Boolean).join(', ') || (['abn', 'referring_provider'].includes(r.kind) ? 'Needed before billing' : '');
}
type Line = { key: string; kind: string; rule: Rule | null };
/** Rules nobody answered yet: what each decides, and a press records the answer. */
function OpenRules({ lines, edit, onOpen }: { lines: Line[]; edit: boolean; onOpen: (l: Line) => void }) {
  const pick = usePickLabel();
  return <DataTable<Line> once opens={edit ? { run: onOpen } : null} rowKey="key" dataSource={lines} scroll={{ x: 'max-content' }} cards={['What it decides']} pagination={false} columns={[{ title: 'Rule', key: 'k', render: (_, l) => <b className="bl-nowrap">{pick('payer_rule_kind', l.kind)}</b> }, { title: 'What it decides', key: 'h', className: 'bl-long', render: (_, l) => <span className="bl-needs">{KINDS[l.kind]?.help ?? ''}</span> }]} />;
}
function RuleTable({ lines, loading, withPayer, edit, onOpen, empty }: { lines: Line[]; loading: boolean; withPayer: boolean; edit: boolean; onOpen: (l: Line) => void; empty: string }) {
  const pick = usePickLabel(); const words = useRuleWords(); const state = (l: Line) => l.rule?.status ?? 'not_configured';
  return (
    <DataTable<Line> once opens={{ run: onOpen, when: () => edit }} rowKey="key" loading={loading} dataSource={lines} scroll={{ x: 'max-content' }} cards={[...(withPayer ? ['Payer'] : []), 'Report as', 'Answered by', 'Document']} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (t) => count(t, 'rule') }} locale={{ emptyText: <Nothing title={empty} /> }}
      columns={[
        { title: 'Rule', key: 'k', render: (_, l) => <span className="bl-needs"><b>{pick('payer_rule_kind', l.kind)}</b>{l.rule?.contract_id && <span className="bl-under">Only for {label(l.rule, 'contract_id')}</span>}</span> },
        ...(withPayer ? [{ title: 'Payer', key: 'p', render: (_: unknown, l: Line) => (l.rule ? label(l.rule, 'payer_id') : '') }] : []),
        { title: 'Report as', key: 'w', render: (_, l) => (l.rule && state(l) !== 'not_configured' ? <span className="bl-needs bl-answer">{words(l.rule)}</span> : <None>No answer yet</None>) },
        { title: 'Answered by', key: 's', render: (_, l) => <Status tone={TONE[state(l)] ?? 'none'}>{pick('payer_rule_status', state(l))}</Status> },
        { title: 'Document', key: 'o', render: (_, l) => (l.rule?.source ? <span className="bl-needs">{l.rule.source}{l.rule.confirmed_by_name && <span className="bl-under">{l.rule.confirmed_by_name}{l.rule.confirmed_on ? `, ${formatDate(l.rule.confirmed_on)}` : ''}</span>}</span> : <None />) },
        { title: 'In effect', key: 'd', render: (_, l) => (l.rule ? <span className="bl-nowrap">{datesOf(l.rule)}</span> : '') },
      ]} />
  );
}

/** One payer: every question, answered or open. Ended rules stand folded below. */
export function PayerRules({ payerId, payerName, contractId }: { payerId: string; payerName?: string; contractId?: string }) {
  const { can, picklist } = useMeta(); const [open, setOpen] = useState<{ rule: Rule | null; kind?: string } | null>(null); const edit = can('payer_coding_rule.edit'); const add = can('payer_coding_rule.create');
  const q = useAll<Rule>('payer_coding_rule', { filters: [{ field: 'payer_id', op: 'eq', value: payerId }], sort: [{ field: 'effective_from', dir: 'desc' }] }); const mine = (q.data ?? []).filter((r) => !contractId || !r.contract_id || r.contract_id === contractId); const live = mine.filter((r) => periodOf(r) !== 'ended'); const ended = mine.filter((r) => periodOf(r) === 'ended');
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load payer rules" />;
  const lines = (picklist('payer_rule_kind')?.options ?? []).flatMap(({ value: kind }): Line[] => { const own = live.filter((r) => r.kind === kind); return own.length ? own.map((rule) => ({ key: rule.id, kind, rule })) : [{ key: kind, kind, rule: null }]; });
  const answered = lines.filter((l) => l.rule && l.rule.status !== 'not_configured'); const asked = lines.filter((l) => !answered.includes(l));
  return (
    <Section title={contractId ? 'Payer rules' : payerName || 'Payer rules'} extra={add && contractId ? <Button size="small" onClick={() => setOpen({ rule: null })}>Add rule</Button> : undefined}>
      {(q.isLoading || answered.length > 0) && <RuleTable lines={answered} loading={q.isLoading} withPayer={false} edit={edit || add} empty="No payer rules" onOpen={(l) => setOpen({ rule: l.rule, kind: l.kind })} />}
      {!q.isLoading && asked.length > 0 && <><h3 className="pg-waiting">{count(asked.length, 'rule')} without an answer</h3><p className="ss-quiet">Ask the payer{edit || add ? ', then open the rule and record what it said' : ''}.</p><OpenRules lines={asked} edit={edit || add} onOpen={(l) => setOpen({ rule: l.rule, kind: l.kind })} /></>}
      {ended.length > 0 && <Fold title="Ended rules" summary={`${ended.length}`}><RuleTable lines={ended.map((rule) => ({ key: rule.id, kind: rule.kind, rule }))} loading={false} withPayer={false} edit={edit} empty="" onOpen={(l) => setOpen({ rule: l.rule })} /></Fold>}
      {open && <RulePanel key={open.rule?.id ?? open.kind ?? 'new'} rule={open.rule} payerId={payerId} kind={open.kind} onClose={() => setOpen(null)} />}
    </Section>
  );
}

const TABS: Array<[Period, string, string]> = [['current', 'In effect', 'No payer rules in effect'], ['future', 'Starting later', 'No rules that start later'], ['ended', 'Ended', 'No ended rules']];
export function SetupRules() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const payer = params.get('payer'); const [open, setOpen] = useState<Rule | 'new' | null>(null); const q = useAll<Rule>('payer_coding_rule', { sort: [{ field: 'effective_from', dir: 'desc' }] }); const all = q.data ?? []; const show = (TABS.some(([k]) => k === params.get('show')) ? params.get('show') : 'current') as Period; const of = (p: Period) => all.filter((r) => periodOf(r) === p);
  const put = (key: string, value: string | null) => setParams((now) => { const next = new URLSearchParams(now); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  const bar = <div className="ss-list-toolbar"><div className="bl-filter-wide"><LookupInput object="payer" placeholder="Payer" value={payer ?? undefined} onChange={(v) => put('payer', v)} /></div></div>;
  return (
    <SetupPage title="Payer rules" actions={can('payer_coding_rule.create') && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>Add rule</Button>}>
      {payer ? <>{bar}<PayerRules payerId={payer} /></> : <>
        <PartTabs activeKey={show} onChange={(k) => put('show', k === 'current' ? null : k)} items={TABS.map(([key, name]) => ({ key, label: <>{name}{of(key).length ? <Count n={of(key).length} /> : null}</> }))} />
        {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load payer rules" /> : <section className="pg-sheet">{bar}<RuleTable lines={of(show).map((rule) => ({ key: rule.id, kind: rule.kind, rule }))} loading={q.isLoading} withPayer edit={can('payer_coding_rule.edit')} empty={TABS.find(([k]) => k === show)![2]} onOpen={(l) => setOpen(l.rule)} /></section>}
      </>}
      {open && <RulePanel key={open === 'new' ? 'new' : open.id} rule={open === 'new' ? null : open} payerId={open === 'new' ? payer ?? undefined : open.payer_id} onClose={() => setOpen(null)} />}
    </SetupPage>
  );
}
