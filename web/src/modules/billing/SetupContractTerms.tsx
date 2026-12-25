// The terms of one payer contract as facts, each group with its own Edit panel: how units are counted, when claims are due, how claims are built,
// and whether the terms were checked against the signed contract. A change to a controlled term carries its source and waits for a second person.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, InputNumber } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { FieldDef } from '../../lib/types';
import { FieldInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Notice, Status } from '../../ui/Page';
import { CountyInvoice } from './CountyInvoice';
import { billingPost, useBillingRefresh } from './data';
import { FacilityDefaults, type FacilityValues } from './facilityShared';
import { count, errorText, label, paths, usePickLabel } from './shared';
import { filingSentence, type Contract, type Tier, type UnitPreview } from './setupData';
import { ChangeSource, datesOf, EditableFacts, None, PanelForm, useSetupSave, yes } from './setupShared';

type Group = 'contract' | 'units' | 'filing' | 'answers' | 'overpayments' | 'claims' | 'facility' | 'confirmation';
const KEYS: Record<Group, string[]> = {
  contract: ['name', 'payer_id', 'program_id', 'billing_provider_id', 'contract_reference', 'effective_from', 'effective_to', 'status', 'billing_owner_id', 'billing_backup_id'],
  units: ['unit_rule', 'unit_definition', 'unit_aggregation', 'case_rate_trigger'],
  filing: ['filing_rule', 'filing_months', 'timely_filing_days', 'filing_target_days', 'reduction_tiers'],
  answers: ['expected_payment_days', 'correction_days', 'correction_months', 'dispute_days', 'dispute_months', 'appeal_days', 'dispute_ack_business_days', 'dispute_decision_business_days'],
  overpayments: ['overpayment_rule', 'overpayment_days', 'overpayment_months'],
  claims: ['claim_form', 'claim_grouping', 'same_day_lines', 'max_lines_per_claim', 'auth_required', 'auth_exempt_outreach', 'claim_filing_indicator', 'default_diagnosis', 'hold_other_coverage', 'eligibility_window'],
  facility: ['facility_defaults'],
  confirmation: ['terms_confirmed', 'confirmed_by_name', 'confirmed_on', 'confirmation_reference', 'notes'],
};
const TITLE: Record<Group, string> = { contract: 'Contract', units: 'Units', filing: 'When claims are due', answers: 'Payment, corrections and disputes', overpayments: 'Overpayments', claims: 'Claim rules', facility: 'Institutional claims', confirmation: 'Confirmation' };
// Without these a change is saved at once. Every other term waits for a second person (the server keeps the list).
const FREE = ['name', 'payer_id', 'program_id', 'contract_reference', 'status', 'billing_owner_id', 'billing_backup_id', 'expected_payment_days', 'dispute_ack_business_days', 'dispute_decision_business_days', 'filing_target_days', 'notes'];
const monthly = (rule: unknown) => rule === 'months_after_service_month' || rule === 'months_from_service';

/** How a visit of some length is counted under the chosen rule, before it is saved. */
function UnitRulePreview({ rule }: { rule?: string | null }) {
  const [minutes, setMinutes] = useState<number | null>(20);
  const q = useQuery({ queryKey: ['billing', 'units-preview', rule, minutes], queryFn: () => billingPost<UnitPreview>('/units/preview', { rule, minutes }), enabled: Boolean(rule) && minutes !== null, staleTime: 5 * 60_000 });
  if (!rule) return <p className="ss-quiet">Without a unit rule here, on the code or on the rate, charges are put on hold.</p>;
  return (
    <div className="bl-try" aria-live="polite">
      <label htmlFor="unit-preview-minutes">Test with a visit of</label><InputNumber id="unit-preview-minutes" min={0} max={1440} precision={0} suffix="minutes" value={minutes} onChange={setMinutes} />
      <span>{q.error ? errorText(q.error) : q.data ? <><b>{q.data.notReportable ? 'Not billable' : count(q.data.units, 'unit')}</b> {q.data.explanation}</> : null}</span>
    </div>
  );
}

function Tiers({ unit }: { unit: string }) {
  return (
    <Form.List name="reduction_tiers">{(rows, { add, remove }) => (
      <div className="bl-tiers">
        <h3>Paid less when late</h3>
        {rows.map((row) => (
          <div key={row.key} className="bl-tier">
            <Form.Item name={[row.name, 'through']} label={`Through ${unit}`} rules={[{ required: true, message: 'Enter a number.' }]}><InputNumber min={1} max={1825} precision={0} className="ss-full" /></Form.Item>
            <Form.Item name={[row.name, 'reduce_percent']} label="Underpayment threshold" rules={[{ required: true, message: 'Enter a percent.' }]}><InputNumber min={1} max={100} suffix="%" className="ss-full" /></Form.Item>
            <Button type="text" icon={<Icon name="close" />} aria-label="Remove step" onClick={() => remove(row.name)} />
          </div>
        ))}
        <Button icon={<Icon name="plus" />} onClick={() => add({})}>Add step</Button>
      </div>
    )}</Form.List>
  );
}

function TermsPanel({ contract, group, onClose }: { contract: Contract; group: Group; onClose: () => void }) {
  const { object } = useMeta(); const { message } = App.useApp(); const save = useSetupSave(); const defs = new Map(object('payer_contract')!.fields.map((f) => [f.key, f])); const keys = KEYS[group];
  const was = (key: string) => (key === 'reduction_tiers' ? (Array.isArray(contract.reduction_tiers) ? contract.reduction_tiers : []) : contract[key] ?? null);
  const now = (key: string, v: Record<string, unknown>) => (key !== 'reduction_tiers' ? (v[key] === undefined || v[key] === '' ? null : v[key])
    : ((v[key] as Tier[] | undefined) ?? []).filter((t) => Number(t?.through) > 0 && Number(t?.reduce_percent) > 0).map((t) => ({ through: Number(t.through), reduce_percent: Number(t.reduce_percent) })).sort((a, b) => a.through - b.through));
  const changed = (v: Record<string, unknown>) => keys.filter((k) => JSON.stringify(was(k)) !== JSON.stringify(now(k, v)));
  const field = (key: string, extra: { label?: string; help?: ReactNode; required?: boolean } = {}) => {
    const def = defs.get(key) as FieldDef | undefined; if (!def) return null; const name = extra.label ?? def.label;
    return <Form.Item key={key} name={key} label={name} extra={extra.help} rules={def.required || extra.required ? [{ required: true, message: `${name} is required.` }] : []}><FieldInput field={def} initialLabel={contract._labels?.[key]} /></Form.Item>;
  };
  const two = (...items: ReactNode[]) => <div className="bl-form-row">{items}</div>;
  const body = (v: Record<string, unknown>): ReactNode => {
    switch (group) {
      case 'contract': return <>{field('name')}{two(field('payer_id'), field('program_id', { help: 'Leave blank to apply to all programs.' }))}{two(field('billing_provider_id', { help: 'Leave blank to use the default.' }), field('contract_reference'))}{two(field('effective_from'), field('effective_to'))}{two(field('billing_owner_id'), field('billing_backup_id'))}{field('status')}</>;
      case 'units': return <>{field('unit_rule')}<UnitRulePreview rule={v.unit_rule as string} />{field('unit_definition', { help: 'As worded in the contract.' })}{field('unit_aggregation')}{field('case_rate_trigger', { help: 'Only for rates paid by month or by authorization.' })}</>;
      case 'filing': { const byMonth = monthly(v.filing_rule); return <>{field('filing_rule')}{two(byMonth ? field('filing_months', { label: 'Months', required: true }) : field('timely_filing_days', { label: 'Days' }), field('filing_target_days', { label: 'The agency’s own target (days)', help: 'Charges past it are marked in the queue.' }))}<Tiers unit={byMonth ? 'month' : 'day'} /><p className="bl-worked" role="status"><span>{filingSentence(v)}.</span></p></>; }
      case 'answers': return <>{field('expected_payment_days', { label: 'Payment expected after (days)' })}{two(field('correction_months'), field('correction_days', { help: 'Used when no months are set.' }))}{two(field('dispute_months'), field('dispute_days', { help: 'Used when no months are set.' }))}{field('appeal_days')}{two(field('dispute_ack_business_days', { label: 'Plan acknowledges a dispute in (business days)' }), field('dispute_decision_business_days', { label: 'Plan decides a dispute in (business days)' }))}</>;
      case 'overpayments': return <>{field('overpayment_rule', { label: 'Money is returned' })}{v.overpayment_rule ? (v.overpayment_rule === 'months_from_remittance' ? field('overpayment_months', { label: 'Months', required: true }) : field('overpayment_days', { label: 'Days', required: true })) : null}</>;
      case 'claims': return <>{field('claim_form')}{field('claim_grouping')}{field('same_day_lines')}{two(field('max_lines_per_claim', { help: 'Leave blank to use the agency limit.' }), field('claim_filing_indicator'))}{field('default_diagnosis')}{field('auth_required')}{v.auth_required ? field('auth_exempt_outreach') : null}{field('hold_other_coverage')}{field('eligibility_window')}</>;
      case 'facility': return <Form.Item name="facility_defaults" noStyle><FacilityDefaults /></Form.Item>;
      case 'confirmation': return <>{field('terms_confirmed', { label: 'Every term and rate was checked against the signed contract' })}{v.terms_confirmed ? <>{two(field('confirmed_by_name', { required: true }), field('confirmed_on', { required: true }))}{field('confirmation_reference', { label: 'Document and page', required: true })}</> : null}{field('notes')}</>;
    }
  };
  return (
    <PanelForm<Record<string, unknown>> title={TITLE[group]} ok="Save" initial={Object.fromEntries(keys.map((k) => [k, was(k) ?? undefined]))} onClose={onClose}
      onSave={async (_, form) => {
        const v = form.getFieldsValue(true) as Record<string, unknown>; const patch = Object.fromEntries(changed(v).map((k) => [k, now(k, v)])); if (!Object.keys(patch).length) { message.info('Nothing was changed.'); return; }
        const source = String(v._source ?? '').trim() || (patch.terms_confirmed || contract.terms_confirmed ? String(v.confirmation_reference ?? '').trim() : '');
        await save('payer_contract', contract.id, { ...patch, _version: contract.updated_at, ...(source ? { _source: source, _effective_date: v._effective_date ?? null } : {}) }, patch.terms_confirmed ? 'Terms confirmed' : 'Contract saved');
      }}>
      {(form) => <Form.Item noStyle shouldUpdate>{() => { const v = form.getFieldsValue(true) as Record<string, unknown>; return <>{body(v)}{changed(v).some((k) => !FREE.includes(k)) && !(group === 'confirmation' && v.terms_confirmed) && <ChangeSource />}</>; }}</Form.Item>}
    </PanelForm>
  );
}

export function SetupContractTerms({ contract: c, canEdit }: { contract: Contract; canEdit: boolean }) {
  const { can, personName } = useMeta(); const pick = usePickLabel(); const refresh = useBillingRefresh(); const [editing, setEditing] = useState<Group | null>(null); const payer = useRecord('payer', c.payer_id);
  const waiting = useRecords('billing_change', { filters: [{ field: 'record_id', op: 'eq', value: c.id }, { field: 'status', op: 'eq', value: 'pending' }], pageSize: 20 }, can('billing_change.view')).data?.records ?? [];
  const edit = (group: Group) => canEdit && (() => setEditing(group)); const days = (n: unknown, unit = 'day') => (Number(n) > 0 ? count(Number(n), unit) : <None>Not set</None>); const either = (months: unknown, d: unknown) => (Number(months) > 0 ? count(Number(months), 'month') : days(d));
  const text = (v: unknown) => (v ? String(v) : <None>Not set</None>); const chosen = (list: string, v: unknown) => pick(list, v) || <None>Not set</None>; const f = (c.facility_defaults ?? {}) as FacilityValues; const names = (r: string, fallback: string) => (c[r] ? label(c, r) : <None>{fallback}</None>);
  return (
    <>
      <Notice of={[
        waiting.length > 0 && { tone: 'info', title: `${count(waiting.length, 'change')} to these terms ${waiting.length === 1 ? 'waits' : 'wait'} for approval`, why: 'Until then the terms below apply.', action: <Link to={waiting.length === 1 ? paths.setupAt('changes', waiting[0]!.id) : paths.setupAt('changes')}>{waiting.length === 1 ? 'Open the change' : 'Open the changes'}</Link> },
        !c.terms_confirmed && { tone: 'warn', title: 'The terms were not checked against the signed contract', why: 'Charges under this contract are on hold until the terms are confirmed.', action: canEdit && <Button data-saves size="small" onClick={() => setEditing('confirmation')}>Confirm terms</Button> },
      ]} />
      <EditableFacts title={TITLE.contract} onEdit={edit('contract')} items={[['Payer', label(c, 'payer_id', 'No payer')], ['Program', names('program_id', 'All programs')], ['Billing provider', names('billing_provider_id', 'The default')], ['Contract number', text(c.contract_reference)], ['In effect', datesOf(c)], ['Billing owner', c.billing_owner_id ? personName(c.billing_owner_id) : <None>No one</None>], ['Billing backup', c.billing_backup_id ? personName(c.billing_backup_id) : <None>No one</None>]]} />
      <EditableFacts title={TITLE.units} onEdit={edit('units')} status={c.unit_rule ? undefined : <Status tone="warn">Not set</Status>} items={[['Unit rule', chosen('unit_rule', c.unit_rule)], ['Unit definition', text(c.unit_definition)], ['Units counted', chosen('unit_aggregation', c.unit_aggregation ?? 'per_contact')], c.case_rate_trigger && ['Case rate starts with', chosen('case_rate_trigger', c.case_rate_trigger)]]} />
      <EditableFacts title={TITLE.filing} onEdit={edit('filing')} items={[['Last day', filingSentence(c)], ['The agency’s own target', Number(c.filing_target_days) > 0 ? `${count(Number(c.filing_target_days), 'day')} after the service` : <None>None</None>]]} />
      <EditableFacts title={TITLE.answers} onEdit={edit('answers')} items={[['Payment expected after', days(c.expected_payment_days)], ['Corrected claim', either(c.correction_months, c.correction_days)], ['Dispute', either(c.dispute_months, c.dispute_days)], ['Appeal after the decision', days(c.appeal_days)], ['Plan acknowledges a dispute in', days(c.dispute_ack_business_days, 'business day')], ['Plan decides a dispute in', days(c.dispute_decision_business_days, 'business day')]]} />
      <EditableFacts title={TITLE.overpayments} onEdit={edit('overpayments')} items={[['Money is returned', c.overpayment_rule ? `${c.overpayment_rule === 'months_from_remittance' ? count(Number(c.overpayment_months), 'month') : count(Number(c.overpayment_days), 'day')} after ${c.overpayment_rule === 'days_from_identified' ? 'the overpayment was found' : 'the remittance date'}` : <None>Not set</None>]]} />
      <EditableFacts title={TITLE.claims} onEdit={edit('claims')} items={[['Claim form', chosen('claim_form', c.claim_form)], ['Claim grouping', chosen('claim_grouping', c.claim_grouping)], ['Same service twice in a day', chosen('same_day_lines', c.same_day_lines ?? 'separate')], ['Lines on a claim', c.max_lines_per_claim ? `Up to ${c.max_lines_per_claim}` : <None>The agency’s limit</None>], ['Authorization needed', c.auth_required ? (c.auth_exempt_outreach ? 'Yes, not for outreach' : 'Yes') : yes(false)], ['Claim filing indicator', text(c.claim_filing_indicator)], ['Member has other coverage', c.hold_other_coverage ? 'The charge waits' : 'The charge warns'], ['An eligibility check covers', c.eligibility_window ? chosen('eligibility_window', c.eligibility_window) : 'The agency’s setting'], ['Default diagnosis', text(c.default_diagnosis)]]} />
      {c.claim_form === '837i' && <EditableFacts title={TITLE.facility} onEdit={edit('facility')} items={Object.keys(f).length ? facilityFacts(f) : [['Standing values', <None key="n">The agency’s, from Claim settings</None>]]} />}
      {(payer.data?.type === 'county' || Boolean(c.invoice_format)) && <CountyInvoice contract={c} canEdit={canEdit} onSaved={refresh} />}
      <EditableFacts title={TITLE.confirmation} onEdit={edit('confirmation')} status={c.terms_confirmed ? <Status tone="good">Confirmed</Status> : <Status tone="warn">Not confirmed</Status>} items={[c.terms_confirmed && ['Confirmed by', c.confirmed_by_name ? `${c.confirmed_by_name}${c.confirmed_on ? `, ${formatDate(c.confirmed_on)}` : ''}` : <None key="n">Not recorded</None>], ['Document and page', text(c.confirmation_reference)], ['Notes', text(c.notes)]]} />
      {editing && <TermsPanel contract={c} group={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
/** The standing values of institutional claims, only the ones that are set. */
export const facilityFacts = (f: FacilityValues): Array<[string, ReactNode] | false | null | undefined | ''> => [f.bill_type && ['Type of bill', f.bill_type], f.revenue_code && ['Revenue code', f.revenue_code], f.admission_type && ['Admission type', f.admission_type], f.point_of_origin && ['Point of origin', f.point_of_origin], f.discharge_status && ['Discharge status', f.discharge_status],
  f.condition_codes?.length ? ['Condition codes', f.condition_codes.join(', ')] : null, f.attending && ['Attending provider', [f.attending.first_name, f.attending.last_name].filter(Boolean).join(' ') || f.attending.npi || 'Chosen by staff'], f.report_rendering && ['Rendering provider', 'Reported on the claim']];
